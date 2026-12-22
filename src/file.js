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

export { CameraView, checkUnsaved, escapeHtml, FileSrc, FileListView, FileSystemView, LocalFileView };
import { animMs, css, ButtonGroup, clamp, clearChildren, dataIndex, delay, delayMs, Drag, getBox, helm, iconSvg, listen, dialog, noTranslate, Schedule, strToHash, toast, unlisten } from "./common.js";
import { Score } from "./score.js";
import { panels, Select } from "./panel.js";
// -skip

let bytesToBase64DataUrl = async (bytes, type = "application/octet-stream") => {
  // This function is copied directly from
  // "https:\/\/developer.mozilla.org/en-US/docs/Web/API/Window/btoa"
  return await new Promise((resolve, reject) => {
    let reader = Object.assign(new FileReader(), {
      onload: () => resolve(reader.result),
      onerror: () => reject(reader.error),
    });
    reader.readAsDataURL(new File([bytes], "", { type }));
  });
};

let err = (call, msg) => {
  console.warn(`**** Podium FileSrc error in call: ${call}`, msg);
  console.trace();
  throw new Error(msg, { cause: "fileSrc" });
};

let errDialog = (error, msg) => {
  // Craft an error dialog, given an exception variable and a msg.
  // error.message is plain text (it may quote external sources), so it's escaped: newlines become line breaks.
  let message = () => escapeHtml(error.message).replace(/\n/g, "<br>");
  if (error.name == "AbortError") return; // thrown when browser's open/save panels are cancelled
  else if (error.cause == "cancelled") return toast("Cancelled");
  else if (error.cause == "timeout") dialog("Timed out waiting for authentication");
  else if (error.cause == "security") dialog(`<em>Security Error</em><br><br><strong>${message()}</strong>`);
  else if (error.cause == "fileSrc") dialog(`<em>${msg}</em><br><br><strong>${message()}</strong>`);
  else {
    console.error(`*** Unexpected Podium Error:`, error);
    dialog(`<em>Unexpected Error</em><br><br><strong>${msg}</strong><br><br>Details in console.`);
  }
};


let setMergeRange = (doc) => {
  // Set the Merge cell's page range for pdf-lib PDFDocument @doc: at first, all of its pages. Its
  // pages are numbered as they were in PODIUM, by the Numbers settings saved in its attachment,
  // if it has one (see layout.js, which shows the range).
  let pgKnt = doc.getPageCount(), numbers = Score.podiumJson(doc)?.menu?.page?.cells?.numbers;
  _menu_.rings.page.cells.merge.range = { from: 1, to: pgKnt, pgKnt,
    numbers: { prelim: parseInt(numbers?.prelim) || 0, first: parseInt(numbers?.first) || 1 } };
};

let checkMergePdf = async (data) => {
  // Try loading pdfData with pdf-lib before storing it for merge.
  // Returns data if loadable, null if copy protected (pdf-lib rejects any encrypted pdf) or unreadable.
  let { PDFDocument } = PDFLib;
  try {
    setMergeRange(await PDFDocument.load(data));
    return data;
  } catch (err) {
    if (!(err.message?.includes('encrypted') || err.message?.includes('Encrypt'))) throw err;
    // A copy protected pdf can't be merged: that cancels the merge (and releases any pdf already loaded for it)
    let mergeCell = _menu_.rings.page.cells.merge;
    mergeCell.pdfData = null;
    if (_menu_.rings.page.activeCell === mergeCell) _menu_.activateCell(null);
    dialog("This PDF is copy protected, so it can't be merged.", { OK: { svg: "OK" } });
    return null;
  }
};

let activateMerge = (pdfData, name) => {
  let mergeCell = _menu_.rings.page.cells.merge;
  mergeCell.pdfData = pdfData;
  mergeCell.range.name = name; // Shown while merging: see layout.js.
  if (_menu_.rings.page.activeCell !== mergeCell) _menu_.activateCell(mergeCell);
  _menu_.autoOff.run(4000 + _gs_ * 3.5);
  toast("Tap score to merge");
};

let checkUnsaved = async (msg = "Warning: current score has unsaved changes. Open anyway?", close = false) => {
  // Display a confirm dialog if there is a dirty _score_ that would be overriden
  // without saving by opening a new Score. Return promise that resolves to true iff user clicks "Open".
  // When close if true, "Open" is replaced with "Close".
  return new Promise(async (accept, reject) => {
    if(_score_ && _score_.dirty) {
      dialog(msg,
        close ?  { Close: { svg: "Close"}, Cancel: { svg: "Cancel" } }:
                 { Open: { svg: "Open" }, Cancel: { svg: "Cancel" } },
        (e, prop, tag, args) => {
          args.close();
          accept(tag == "Open" || tag == "Close");
        }
      )}
    else accept(true);
  })
}



let checkFileSize = async (name, size) => {
  let mem = navigator.deviceMemory; // GB, Chrome/Edge only
  let cores = navigator.hardwareConcurrency || 4;
  let MAX_FILE_SIZE = (mem >= 8 || (!mem && cores >= 8)) ? 120 : 40;
  MAX_FILE_SIZE *= 1024 * 1024;
  checkPath(name);
  if (size == 0)
    throw new Error('File is empty', { cause: "security" });
  if (size > MAX_FILE_SIZE) {
    return new Promise((resolve, reject) => {
        dialog(
          `Large File Warning<br><br>
           File: <i translate="no">${escapeHtml(name)}</i><br>
           Size: <strong>${(size / 1024 / 1024).toFixed(1)}MB</strong><br><br>
           This file exceeds the recommended size limit of ${(MAX_FILE_SIZE / 1024 / 1024).toFixed(0)}MB.<br>
           Loading will work, but saving may be slow or fail on large files.<br><br>
           Continue anyway?`,
          { Continue: { svg: "Open" }, Cancel: { svg: "Cancel" } },
          (e, prop, tag, args) => {
            args.close();
            if (tag == "Continue") {
              resolve();
            } else {
              reject(new Error("File loading cancelled by user", { cause: "cancelled" }));
            }
          }
        );
      });
  }
};


let checkPath = (...args) => {
  for(let arg of args)
    if(arg && (arg.includes('../') || arg.includes('..\\') || arg.includes('\0')))
      throw new Error('Invalid path', { cause: 'security' });
}


// Paths are PODIUM's own "/"-separated strings of folder names (cache keys, and what the
// breadcrumb shows), but Google Drive allows "/" inside a name. Within a path, such a "/"
// is stored as U+2215 (∕, which looks the same), so a path still splits into its folders;
// names themselves, and every provider API call (Drive uses ids), are unchanged. Dropbox
// and OneDrive forbid "/" in names, so their API paths are unaffected.
let pathJoin = (path, name) => path + "/" + name.replaceAll("/", "\u2215");

let escapeHtml = (str) => {
  if (!str) return '';
  return str.toString()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;') //" <- keep double quotes balanced for build.py
    .replace(/'/g, '&#x27;'); 
}

let getPlainChallenge = (bytes = 32) => {
  // generate cryptograpically secure array of random bytes for use in oauth2 PKCE flow
  let randomBytes = new Uint8Array(bytes);
  crypto.getRandomValues(randomBytes);
  return Array.from(randomBytes, byte => byte.toString(16).padStart(2, '0')).join('');
};



/**
class FileSrc
  The Scores panel allows scores to be opened/saved from either the
  local file system, or from one of several commercial cloud-based
  file systems implementing hierarchical (tree-structured) file
  storage systems. Data from each cloud-based system is manipulated
  through a corresponding "Src" class that makes calls on that
  system's native api. Currently, Google Drive, Dropbox, and Microsoft
  OneDrive are implemented.

  Note: whenever the term "path" is used in this module, it refers to
  a *string* path with no leaf node, i.e. all nodes are directories
  (folders).  The root path is "", and path components are *separated*
  by '/'s.  When the term "name" is used, it refers to a file's name,
  *not including* its path.

  Ascii art inheritance hierarchy:

               FileSrc
               /      \
         LocalSrc    CachedSrc
                     /     |   \
               GDriveSrc DbxSrc ODriveSrc

  All FileSrc subclasses are singletons, created on demand, and accessed
  though FileSrc static methods.

  CachedSrc defines the following functions:

    auth(), getDir(), getFile(), renameDir(), renameFile(),
    trashDir(), trashFile, putFile(), putDir()

  It also provides a caching mechanism that serves to reduce the
  number of calls to the native cloud provider api's by storing (with
  timeouts) fetched filesystem data.

  CachedSrc subclasses implement the underpinnings of this api by
  defining the auth() function for authentication/authorization
  through OAUTH 2, and by defining a series of calls that
  corresponding to the CachedSrc api:

    getDirSrc(), getFileSrc(), ...

  ...that do the actually work of uploading/downloading data
  from the various cloud-based file systems. In all cases, these
  functions use the cloud-based systems REST interface rather than
  the cloud provider's libaries.  
**/

class FileSrc {
  static refs = null;

  // ref is string or singleton instance
  static get(ref) {
    // FileSrc.refs is a 2-way mapping between Score.sources (strings that
    // identify the "source" of a score) and FileSrc instances...classes
    // that implement the source's api for accessing files. The FileSrc
    // instances are created lazily on first access.
    // @ref is a string from Score.sources OR a (singleton) instances of
    // a FileSrc subclass.
      if (!FileSrc.refs) FileSrc.refs = new Map();
      let refs = FileSrc.refs;
      if (refs.has(ref)) return refs.get(ref);
      let src;
      if (ref == Score.sources.local) src = new LocalSrc();
      else if (ref == Score.sources.gdrive) src = new GDriveSrc();
      else if (ref == Score.sources.dbx) src = new DbxSrc();
      else if (ref == Score.sources.odrive) src = new ODriveSrc();
      else if (ref == Score.sources.url) src = new UrlSrc();
      FileSrc.refs.set(ref, src); // ref -> src
      FileSrc.refs.set(src, ref); // src -> ref
      return src;
  }

  static async openActiveScore(cell) {
    let score = _score_;
    let src = score ? FileSrc.get(score.source) : null;
    if (!src) {
      // menu's score/open/up called, but no active score:
      // in this case, bring panel onscreen
      let panel = panels[cell.name + "Panel"].get(cell);
      if (panel.elm.style.visibility != "visible") {
        let box = getBox(_menu_.grip);
        panel.elm.style.left = box.x + box.width / 2 + "px";
        panel.elm.style.top = box.y + box.height / 2 + "px";
        panel.show();
        delay(10, () => panel.setPosition(_menu_.grip));
      }
      return;
    }

    // This is effectively a "revert", hence we prompt user to confirm
    return new Promise(async (accept, reject) => {
      dialog("Confirm. Revert To Saved?", { Revert: { svg: "Open" }, Cancel: { svg: "Cancel" } }, async (e, prop, tag, args) => {
        try {
          args.close();
          if (tag == "Cancel") return;
          // A local score with no file handle is re-picked through the browser's file
          // picker: don't cover the picker with the shade (it would sit under the picker
          // saying "Downloading", and stay up forever on a platform that never reports a
          // dismissed picker). Shade only the loading, once a file has been picked.
          let picking = !score.fileHandle && src.source == Score.sources.local;
          if (!picking) _shade_.show("Downloading file");
          let data, size, created, modified;
          if (score.fileHandle) {
            let file = await score.fileHandle.getFile();
            data = await file.arrayBuffer();
            size = data.byteLength;
            modified = file.lastModified;
          } else {
            ({ data, size, created, modified } = await src.getFile(score.path, score.name));
          }
          if (picking) _shade_.show("Opening file");
          let fileHandle = score.fileHandle;
          score = await new Score().init(score.source, score.path, score.name, data);
          if (fileHandle) score.fileHandle = fileHandle;
          Score.visit(score, { size, created, modified });
          toast("File reverted.");
        } catch (error) {
          if (!error.handled) errDialog(error, "Error: failed to download file from cloud server.<br>Details in Console.");
        } finally {
          _shade_.hide();
          accept();
        }
      });
    });
  }

  static async saveActiveScore(cell) {
    let score = _score_;
    let src = FileSrc.get(score.source);
    // If no source, or source doesn't support saving (like URL/WWW), show the save panel
    if (!src || typeof src.putFile != 'function') {
      let panel = panels[cell.name + "Panel"].get(cell);
      if (panel.elm.style.visibility != "visible") {
        panel.show();
        panel.setPosition(_menu_.grip);
      }
      return;
    }

    // For local files, reuse the file handle from open (if available) for instant save.
    // Otherwise, get a new handle via file picker while still in user gesture.
    let handle = score.fileHandle || null;
    if (!handle && src instanceof LocalSrc && src.getFileHandle) {
      try {
        handle = await src.getFileHandle(score.name);
        score.fileHandle = handle; // remember for next save
      } catch (error) {
        if (error.name == 'AbortError') return; // User cancelled
        throw error;
      }
    }

    _shade_.show("Saving file");
    // Unlike openActiveScore (i.e. revert), we do not prompt user
    // to save: this seems like a more natural ui experience.
    return new Promise(async (accept, reject) => {
      try {
        let data = await score.toPdf();
        await src.putFile(score.path, score.name, data, handle);
        Score.visit(score, { size: data.length, modified: Date.now() });
        score.setDirty(false);
        toast("File saved.");
      } catch (error) {
        if (error.originalData) {
          dialog(`${escapeHtml(error.message)}<br><br>Save original PDF instead (without Podium modifications)?`,
            { Save: { svg: "Save" }, Cancel: { svg: "Cancel" } }, async (e, prop, tag, args) => {
              args.close();
              if (tag == "Save") {
                try {
                  _shade_.show("Saving original file");
                  let data = error.originalData;
                  await src.putFile(score.path, score.name, data, handle);
                  Score.visit(score, { size: data.length, modified: Date.now() });
                  score.setDirty(false);
                  toast("Original file saved.");
                } catch (err) {
                  errDialog(err, "Failed to save original file");
                } finally {
                  _shade_.hide();
                }
              }
            }
          );
        } else if (error.name != 'AbortError') {
          errDialog(error, "Error: failed to save file.<br>Details in Console.");
        }
      } finally {
        _shade_.hide();
        accept();
      }
    });
  }
}

class LocalSrc extends FileSrc {
  source = Score.sources.local;

  async getFile(path, name, mode) {
    if (window.showOpenFilePicker) {
      let types = mode == "copy"
        ? [{ description: "Image Files", accept: { "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"] } }]
        : [{ description: "PDF Files", accept: { "application/pdf": [".pdf"] } }];
      let [handle] = await showOpenFilePicker({ types });
      let file = await handle.getFile();
      await checkFileSize(file.name, file.size);
      let data = await file.arrayBuffer();
      return { path: null, name: file.name, data: data, created: null, modified: file.lastModified, size: data.byteLength, fileHandle: handle };
    }
    return new Promise((accept, reject) => {
      let input = helm('<input type="file" style="display:hidden;"></input>');
      input.accept = mode == "copy" ? "image/jpeg, image/png" : ".pdf, application/pdf";
      _body_.append(input);
      listen(
        input,
        ["change", "cancel"],
        async (e) => {
          input.remove();
          if (e.type == "cancel") return reject(new Error("", { cause: "cancelled" }));
          let file = e.target.files[0];
          try {
            await checkFileSize(file.name, file.size);
          }
          catch (error) {
            return reject(error);
          }
          let data = await file.arrayBuffer();
          return accept({ path: null, name: file.name, data: data, created: null, modified: file.lastModified, size: data.byteLength });
        },
        { once: true }
      );
      input.click();
    });
  }

  async putFile(path, name, data, handle = null) {
    if (window.showSaveFilePicker) {
      // Use "experimental" file system access api, if supported:
      if (!handle) {
        let options = {
          suggestedName: name,
          types: [
            {
              description: "Podium Files",
              accept: {
                "application/pdf": [".pdf"],
              },
            },
          ],
        };
        handle = await showSaveFilePicker(options);
      }
      let writeable = await handle.createWritable();
      await writeable.write(data);
      await writeable.close();
      let file = await handle.getFile();
      return { name: file.name, modified: file.lastModified };
    } else {
      // Try Web Share API first (works on iOS with "Save to Files" option)
      let file = new File([data], name, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          return { name: name, modified: Date.now() };
        } catch (e) {
          if (e.name == 'AbortError') throw e; // User cancelled
          // Fall through to download approach
        }
      }
      // Fallback: download approach (Android Chrome, Firefox)
      let blob = new Blob([data], { type: 'application/pdf' });
      let url = URL.createObjectURL(blob);
      let link = document.createElement('a');
      link.download = name;
      link.href = url;
      link.target = '_self';
      link.rel = 'noopener';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      return { name: name, modified: Date.now() };
    }
  }

  async getFileHandle(name) {
    // Get a file handle immediately (during user gesture) for later writing
    if (!window.showSaveFilePicker) return null;
    let options = {
      suggestedName: name,
      types: [
        {
          description: "Podium Files",
          accept: {
            "application/pdf": [".pdf"],
          },
        },
      ],
    };
    return await showSaveFilePicker(options);
  }
}

class CachedSrc extends FileSrc {
    /* 
       This comment describes how data fetched from a provider subclass is cached.
       This data is fetched on demand, so most of the time, will have only a
       subset of the provider's data.  All fetched data is timestamped, and when
       a cache entry is accessed, data that was fetched more than "maxCacheAge"
       milliseconds will be refetched in an attempt to keep the cache as "fresh"
       as possible.
       
       The cache is implemented as a javascript object containing a property for
       every directory fetched from its provider. Property names are strings
       representing directory path components seperated by "/"'s. The corresponding
       values are objects containing information about that directory, including
       the files in that directory and the subdirectories in that directory.
       The root path's name is "", i.e. the empty string.

       pseudo-code example:
       
       cache = {

       path1: {id: dirId,
       ts: entryTimeStamp, // will be 0 if not fetched or invalidated
       dirs:  { path2: <<cache.path2>>  // note: self referencing
       path3: <<cache.path3>>
       ...
       }
       files: { name1: { id,name,size,created,modified},
       name2: { id,name,size,created,modified},                          
       nameN: { id,name,size,created,modified},                          
       },
       etc...
       },
       
       path2: { id: dirId,
       ts: entryTimeStamp
       dirs: { ...
       }
       files: { ...
       },
       etc...
       },

       path3: ...
       ...
       }

    */

    // The cache is initialized to root with no subdirs and no files,
    // but with a timestamp (ts) of 0, which will force it to be fetched
    // when first accessed.

    cache = {
        "": { id: "root", name: "", ts: 0, dirs: {}, files: {} },
    };

    maxCacheAge = 2 * 60 * 1000; // two minutes
    extraAuthParams = ""; // sublcasses redefine

    getQuery(url, key) {
        // Returns a query key's value from a url, or null if not found.
        // Always include the "=" in the key. Avoids more code complexity
        // by assuming the key is *not* part of the url's address.
        let i = url.indexOf(key);
        if (i == -1) return null;
        let value = url.substring(i + key.length);
        i = value.indexOf("&");
        value = i == -1 ? value : value.substring(0, i);
        try { return decodeURIComponent(value); } catch(e) { return value; }
    }

    /**
       authenticate using oauth2 PKCE flow
    **/

    clientId = null; // subclass defined
    scopes = null; // subclass defined
    authUrl = null; // subclass defined
    tokenUrl = null; // subclass defined

    redirectUri = `${location.origin}/podauth.html`;
    tokens = null;
    refreshExpiry = 90 * 24 * 60 * 60; // default refresh token expiry in seconds
    authTimeout = 180; // max time in seconds for user to complete authorization

    authPopupOpen(url) {
        // create, open, and return a centered popup window for authentication
        let h = Math.min(screen.height, 1000);
        let w = Math.min(screen.width, 750);
        let x = top.outerWidth / 2 + top.screenX - w / 2;
        let y = top.outerHeight / 2 + top.screenY - h / 2;
        let popup = open(url, "", `popup,height=${h},width=${w},top=${y},left=${x}`);
        // The authPopup often gets hidden behind the main browser window..keep it focused and in front
        let focusInterval = setInterval(() => {
            if (popup && !popup.closed) popup.focus();
            else clearInterval(focusInterval);
        }, 500); 
        return popup;
    }

    // This is called after oauth authentication has run
    authPopupClose(popup) {
        _shade_.pop();
        popup?.close();
    }

    async auth() {
        // Run the oauth 2 PKCE flow to get an authentication token

        let refreshAccessToken = async () => {
            let params = new URLSearchParams();
            params.append('client_id', this.clientId);
            params.append('refresh_token', this.tokens.refresh_token);
            params.append('grant_type', 'refresh_token');

            let response = await fetch(this.tokenUrl, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: params.toString(),
            });

            if (response.ok) {
                let now = Date.now() / 1000;
                let newTokens = await response.json();

                if (!newTokens.refresh_token) {
                    newTokens.refresh_token = this.tokens.refresh_token;
                    newTokens.refresh_expiry = this.tokens.refresh_expiry;
                } else {
                    newTokens.refresh_expiry = now + (newTokens.refresh_token_expires_in || this.refreshExpiry);
                }
                this.tokens = newTokens;
                this.tokens.expiry = now + this.tokens.expires_in;
            } else {
                throw new Error(await response.text());
            }
        }

        // Sync check: if access token is still valid, nothing to do
        if(this.tokens) {
            let now = Date.now() / 1000;
            if(this.tokens.expiry > now) return Promise.resolve();
        }

        // Detect extension context (uses launchWebAuthFlow, not window.open)
        let isExtension = window.chrome && chrome.identity && chrome.runtime?.id;

        // Non-extension only: open popup NOW before any awaits.
        // iOS Safari requires window.open() to be called with transient activation
        // (synchronously from a user event); any await beforehand will block it.
        let popup = isExtension ? null : this.authPopupOpen('about:blank');

        // Try refresh token if available; close popup if it succeeds
        if(this.tokens?.refresh_token) {
            let now = Date.now() / 1000;
            if(this.tokens.refresh_expiry > now) {
                try {
                    await refreshAccessToken();
                    popup?.close();
                    return Promise.resolve();
                } catch(error) {
                    console.warn("Token refresh failed, using full auth.");
                }
            }
        }

        // A blocked popup is harmless if token refresh worked; otherwise fail
        // before starting the authorization poll or showing its shade.
        if(!isExtension && !popup)
            throw new Error("Authentication popup was blocked. Allow popups for this site and try again.", { cause: "fileSrc" });

        // function to create a code challenge
        let base64UrlEncode = (str) =>
            btoa(String.fromCharCode.apply(null, new Uint8Array(str)))
            .replace(/\+/g, "-")
            .replaceAll("/", "_")
            .replace(/=+$/, "");
        let plainChallenge = getPlainChallenge();
        let challenge = base64UrlEncode(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(plainChallenge)));
        let state = getPlainChallenge();
        let timeout = (performance.now() / 1000) + this.authTimeout;

        _shade_.show("Authorizing");
        let fullUrl = `${this.authUrl}?client_id=${this.clientId}&scope=${encodeURIComponent(this.scopes)}&response_type=code&redirect_uri=${encodeURIComponent(this.redirectUri)}&code_challenge_method=S256&code_challenge=${challenge}&state=${state}${this.extraAuthParams}`;
        if (popup) popup.location.href = fullUrl;

        // Return a promise...it runs the "oauth2 PKCE flow for single page web apps":
        return new Promise((resolve, reject) => {
            // exchange code for tokens
            let exchange = async (code, redirectUri) => {
                let params = new URLSearchParams();
                params.append('client_id', this.clientId);
                params.append('redirect_uri', redirectUri);
                params.append('code', code);
                params.append('code_verifier', plainChallenge);
                params.append('grant_type', 'authorization_code');

                let response = await fetch(this.tokenUrl, {
                    method: "POST",
                    headers: { "Content-Type": "application/x-www-form-urlencoded" },
                    body: params.toString(),
                });

                if (response.ok) return await response.json();
                else {
                    throw new Error(await response.text());
                }
            };

            // Extension-specific authentication using launchWebAuthFlow
            if (isExtension) {
                let extRedirectUri = chrome.identity.getRedirectURL();
                let extFullUrl = fullUrl.replace(encodeURIComponent(this.redirectUri), encodeURIComponent(extRedirectUri));

                chrome.identity.launchWebAuthFlow({ url: extFullUrl, interactive: true }, async (responseUrl) => {
                    _shade_.pop();
                    if (chrome.runtime.lastError || !responseUrl) {
                        return reject(new Error(chrome.runtime.lastError?.message || "Authentication failed or was cancelled.", { cause: "cancelled" }));
                    }
                    try {
                        let url = new URL(responseUrl);
                        let code = url.searchParams.get("code");
                        let respState = url.searchParams.get("state");
                        if (respState != state) throw new Error("CSRF attempt blocked.");

                        this.tokens = await exchange(code, extRedirectUri);

                        let now = Date.now() / 1000;
                        this.tokens.expiry = now + this.tokens.expires_in;
                        if(this.tokens.refresh_token)
                            this.tokens.refresh_expiry = now  + (this.tokens.refresh_token_expires_in || this.refreshExpiry);
                        resolve();
                    } catch (e) {
                        reject(e);
                    }
                });
                return;
            }

            // poll for code
            let exchanging = false; // guard against concurrent exchange attempts
            let poll = async () => {
                try {
                    if (popup.closed) throw new Error("Authentication aborted", { cause: "cancelled" });
                    let href = popup.location.href;
                    let params = new URL(href).searchParams;
                    let error = params.get("error");
                    if (error) {
                        let errorMsg = params.get("error_description") || error;
                        throw new Error(`Authentication failed: ${errorMsg}`, { cause: "fileSrc" });
                    }
                    let code = this.getQuery(href, "code=");
                    if (code) {
                        if (exchanging) return; // another poll already handling this code
                        exchanging = true;
                        if(this.getQuery(href, "state=") != state)
                            throw new Error("Possible Cross Site Request Forgery attempt blocked.", {cause:"security"});
                        this.tokens = await exchange(code, this.redirectUri);
                        let now = Date.now() / 1000;
                        this.tokens.expiry = now + this.tokens.expires_in;
                        if(this.tokens.refresh_token) 
                            this.tokens.refresh_expiry = now  + (this.tokens.refresh_token_expires_in || this.refreshExpiry);
                        this.authPopupClose(popup);
                        return resolve();
                    }
                } catch (e) {
                    if (e.name != "SecurityError") {
                        this.authPopupClose(popup);
                        return reject(e);
                    }
                }
                if ((performance.now() / 1000) > timeout) {
                    this.authPopupClose(popup);
                    return reject(new Error("Timed out waiting for user's authorization.", { cause: "timeout" }));
                }
                setTimeout(() => poll(), 20); // try again
            };
            // start polling: can't use delay() here, as on mobile, the popup has focus, so
            // nextAnimationFrame doesn't run
            setTimeout(() => poll(), 50);
        });
    }

    putCache(path, data) {
        let cache = this.cache;
        try {
            // update entry for parentPath (which must be in cache), with data fetched from src
            // subclasses override and immediately call super()
            // Initially, recursively purge all children of path:
            let purgeCache = (path) => {
                let entry = cache[path] || {};
                for (let key of Object.keys(entry.dirs)) purgeCache(pathJoin(path, key));
                delete cache[path];
            };

            let current = cache[path]; // remember current entry
            purgeCache(path); // purge it from cache, then reinsert virgin copy
            cache[path] = {
                id: current.id,
                name: current.name,
                ts: Date.now(),
                dirs: {},
                files: {},
            };
        } catch (error) {
            err(`putCache(${path},...)`, error.message);
        }
        return cache[path];
    }



    async getDir(path, force = false) {
        checkPath(path);
        await this.auth();
        let dir;
        if (this.cache.hasOwnProperty(path)) {
            dir = this.cache[path];
            if (!force && Date.now() - dir.ts <= this.maxCacheAge) return dir;
            if (dir.name == "") return this.putCache(path, await this.getDirSrc(path, dir));
        }
        // load path after recursively loading its parent dir.
        let lastSlashIndex = path.lastIndexOf("/");
        if (lastSlashIndex == -1) {
            Score.visit({ source: this.source, name: dir.name, path: path });
            err(`getDir(${path})`, "Path not found.");
        }
        let parentPath = path.substring(0, lastSlashIndex);
        await this.getDir(parentPath, force);
        return this.putCache(path, await this.getDirSrc(path, this.cache[path]));
    }

    async putDir(path, name) {
        checkPath(path, name);
        await this.auth();
        let srcDir = await this.getDir(path);
        if (!srcDir) {
            err(`putDir(${path},${name})`, "Path not found.");
            Score.visit({ source: this.source, name: name, path: path });
        }
        let newDir = srcDir.dirs[name];
        let file = srcDir.files[name];
        if (newDir || file) err(`putDir(${path},${name})`, "Name in use.");
        await this.putDirSrc(path, name, srcDir);
    }

    async renameDir(path, name, newName) {
        checkPath(path, name, newName);
        await this.auth();
        let srcDir = await this.getDir(path);
        if (!srcDir) {
            Score.visit(null, null, path);
            err(`renameDir(${path},${name},${newName})`, "Path not found.");
        }
        let srcSubDir = srcDir?.dirs[name];
        if (!srcSubDir) {
            Score.visit(null, null, pathJoin(path, name));
            err(`renameDir(${path},${name},${newName})`, "Path not found.");
        }

        if (!srcDir || !srcSubDir) {
            err(`renameDir(${path},${name},${newName})`, "Path not found.");
            Score.visit(null, null, path);
        }
        let dstName = srcDir.files[newName] || srcDir.dirs[newName];
        if (dstName) err(`renameDir(${path},${name},${newName})`, "Name in use.");
        await this.renameDirSrc(path, name, newName, srcDir, srcSubDir);
    }

    async trashDir(path, name) {
        checkPath(path, name);
        await this.auth();
        let parentDir = await this.getDir(path);
        let dir = parentDir.dirs[name];
        if (!dir) {
            Score.visit(null, null, pathJoin(path, name));
            err(`trashDir(${path},${name})`, "Path/Name not found.");
        }
        await this.trashDirSrc(path, name, parentDir, dir);
    }

    async getFile(path, name) {
        checkPath(path,name);
        await this.auth();
        let dir = await this.getDir(path);
        let file = dir.files[name];
        if (!file) {
            Score.visit({ source: this.source, path, name });
            err(`getFile(${path},${name})`, "Path/Name not found.");
        }
        await checkFileSize(name, file.size);

        // the "name" and "path" vars are are here passed back intact. For a LocalSrc, however, the name may have changed, and the path is unknown.
        return { path: path, name: name, data: await this.getFileSrc(path, name, dir, file), size: file.size, created: file.created, modified: file.modified };
    }

    async putFile(path, name, data) {
        checkPath(path, name);
        // Get directory metadata
        let dir = await this.getDir(path);
        if (dir.dirs[name]) return err(`putFile(${path},${name},...)`, "Path not found.");
        await this.putFileSrc(path, name, await data, dir, dir.files[name]);
        // Cache is updated inside putFileSrc with metadata from upload response
    }

    async renameFile(path, name, newName) {
        checkPath(path, name, newName);
        await this.auth();
        let srcDir = await this.getDir(path);
        if (!srcDir) {
            Score.visit({ source: this.source }, null, path);
            err(`renameFile(${path},${name},${newName})`, "Path/Name not found.");
        }
        let srcFile = srcDir?.files[name];
        if (!srcFile) {
            Score.visit({ source: this.source, path, name });
            err(`renameFile(${path},${name},${newName})`, "Path/Name not found.");
        }
        let dstFile = srcDir.files[newName] || srcDir.dirs[newName];
        if (dstFile) err(`renameFile(${path},${name},${newName})`, "Name in use.");
        await this.renameFileSrc(path, name, newName, srcDir, srcFile);
    }

    async trashFile(path, name) {
        checkPath(path, name);
        await this.auth();
        let dir = await this.getDir(path);
        let file = dir.files[name];
        if (!file) {
            Score.visit({ source: this.source, path, name });
            err(`trashFile(${path},${name})`, "Path/Name not found");
        }
        await this.trashFileSrc(path, name, dir, file);
    }
}

/**
class GDriveSrc (i.e. Google Drive);
**/


class GDriveSrc extends CachedSrc {
  source = Score.sources.gdrive;
  clientId = "1049752786050-72rqerj64c1l1vqk26r28qtcahfd6i3v.apps.googleusercontent.com";

  filesUrl = "https://www.googleapis.com/drive/v3/files/";
  uploadUrl = "https://www.googleapis.com/upload/drive/v3/files/";
  folderMimeType = "application/vnd.google-apps.folder";

  constructor() {
    super();
    this.tokens = null;
    this.gisClient = null;
  }

  async loadGIS () {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return window.google;
    return new Promise((resolve, reject) => {
      let  script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = () => resolve(window.google);
      script.onerror = () => reject(new Error("Failed to load Google Identity Services SDK"));
      document.head.append(script);
    });
  }

  preloadGIS() {
    // Best-effort head start: called when the Open/Save panel opens, well before the user
    // might tap the Google Drive tab. auth() awaits loadGIS() before calling
    // requestAccessToken() (which opens the consent popup); if the SDK script is still
    // being fetched at that point, the await breaks the synchronous user-gesture chain
    // mobile browsers require to allow the popup, and Android Chrome silently blocks it.
    // Preloading here means the script is normally already cached by the time the user
    // actually taps Connect. Not used in the extension, which authenticates via
    // chrome.identity.launchWebAuthFlow instead and never loads this remote script.
    if (window.chrome && chrome.identity && chrome.runtime?.id) return;
    this.loadGIS().catch(() => {}); // auth() will retry and surface any real error itself
  }

  async auth() {
    // If we already have a valid token, reuse it
    if (this.tokens && this.tokens.expiry > Date.now() / 1000) return;

    // Extension-specific authentication using launchWebAuthFlow
    if (window.chrome && chrome.identity && chrome.runtime?.id) {
      return new Promise((resolve, reject) => {
        let redirectUri = chrome.identity.getRedirectURL();
        let authUrl = `https://accounts.google.com/o/oauth2/v2/auth?` +
          `client_id=${this.clientId}&` +
          `response_type=token&` +
          `redirect_uri=${encodeURIComponent(redirectUri)}&` +
          `scope=${encodeURIComponent("https://www.googleapis.com/auth/drive")}`;

        _shade_.show("Authorizing");
        chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true }, (responseUrl) => {
          _shade_.pop();
          if (chrome.runtime.lastError || !responseUrl) {
            reject(new Error(chrome.runtime.lastError?.message || "Authentication failed or was cancelled.", {cause:"cancelled"}));
          } else {
            // Parse the access token from the redirect URL hash
            let url = new URL(responseUrl);
            let params = new URLSearchParams(url.hash.substring(1));
            let token = params.get("access_token");
            if (token) {
              this.tokens = {
                access_token: token,
                expiry: Date.now() / 1000 + parseInt(params.get("expires_in") || "3600"),
              };
              resolve();
            } else {
              reject(new Error("No access token returned from Google."));
            }
          }
        });
      });
    }

    let google = await this.loadGIS();

    if (!this.gisClient) {
      this.gisClient = google.accounts.oauth2.initTokenClient({
        client_id: this.clientId,
        scope: "https://www.googleapis.com/auth/drive",
        prompt: '', // leave empty to avoid forcing re-consent every time
        callback: (response) => {
          _shade_.pop();
          if (response.error) {
            this.pendingReject?.(new Error(response.error, { cause: "auth" }));
          } else {
            let now = Date.now() / 1000;
            this.tokens = {
              access_token: response.access_token,
              expiry: now + (response.expires_in || 3600),
            };
            this.pendingResolve?.();
          }
          this.pendingResolve = null;
          this.pendingReject = null;
        },
        error_callback: (error) => {
          // Called when popup is closed or fails to open (error.type: popup_closed, popup_failed_to_open)
          _shade_.pop();
          this.pendingReject?.(new Error("Authentication cancelled by user.", { cause: "cancelled" }));
          this.pendingResolve = null;
          this.pendingReject = null;
        },
      });
    }

    // Wrap GIS callback in a Promise
    return new Promise((resolve, reject) => {
      this.pendingResolve = resolve;
      this.pendingReject = reject;
      _shade_.show("Authorizing");
      this.gisClient.requestAccessToken();
    });
  }

  putCache(path, data) {
    super.putCache(path, data);
    let cache = this.cache;
    for(let obj of data) {
      if (obj.mimeType == this.folderMimeType) {
        let subPath = pathJoin(path, obj.name);
        cache[subPath] = {
          isDir: true,
          name: obj.name,
          id: obj.id,
          created: Date.parse(obj.createdTime),
          modified: Date.parse(obj.modifiedTime),
          ts: 0,
          dirs: {},
          files: {},
        };
        cache[path].dirs[obj.name] = cache[subPath];
      } else
        cache[path].files[obj.name] = {
          isDir: false,
          name: obj.name,
          id: obj.id,
          created: Date.parse(obj.createdTime),
          modified: Date.parse(obj.modifiedTime),
          size: obj.size,
        };
    };
    return cache[path];
  }

  async getDirSrc(path, dir) {
    // dir is the cache entry for path
   let query = "?pageSize=1000&spaces=drive&orderBy=folder desc, name&fields=nextPageToken,files(id,name,mimeType,createdTime,modifiedTime,size)&" + `q='${dir.id}' in parents and trashed=false`;

    let url = this.filesUrl + encodeURI(query);
    let entries = [];

    let loadPage = async (nextPageToken) => {
      let fullUrl = nextPageToken ? url + `&pageToken=${nextPageToken}` : url;
      let fetchPromise = await fetch(fullUrl, {
        method: "GET",
        headers: {
          Authorization: "Bearer " + this.tokens.access_token,
        },
      });
      let response = await fetchPromise;
      if (response.ok) {
        let responseJson = await response.json();
        entries.push(...responseJson.files);
        if ("nextPageToken" in responseJson) await loadPage(responseJson.nextPageToken); // recurse
      } else err(`getDirSrc(${path},${dir}})`, await response.text());
    };
    await loadPage(null); // loads first page; succeeding pages loaded recursively
    return entries;
  }

  async putDirSrc(path, name, srcDir) {
    // create new subDir in path
    let url = this.filesUrl;
    let fetchPromise = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        mimeType: "application/vnd.google-apps.folder",
        name: name,
        parents: [srcDir.id],
      }),
    });
    let response = await fetchPromise;
    if (!response.ok) return err(`putDirSrc(${path},${name},${srcDir}) failed: ${await response.text()}`);
  }

  async renameDirSrc(path, name, newName, srcDir, srcSubDir) {
    let url = this.filesUrl + srcSubDir.id;
    let fetchPromise = await fetch(url, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: newName }),
    });
    let response = await fetchPromise;
    if (response.ok) return true;
    err(`renameDirSrc("${path},${name},${newName},...") failed: ${await response.text()}`);
  }

  async trashDirSrc(path, name, parentDir, dir) {
    let url = this.filesUrl + dir.id;
    let fetchPromise = await fetch(url, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ trashed: true }),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`trashDirSrc(${path},${name},...)) failed: ${await response.text()}`);
  }

  async getFileSrc(path, name, dir, file) {
    let url = this.filesUrl + file.id + "?q=trashed=false&alt=media";
    let fetchPromise = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
      },
    });
    let response = await fetchPromise;
    if (response.ok) return await response.arrayBuffer();
    if (!response.ok) err(`getFileSrc(${path},${name},...) failed: ${await response.text()}`);
  }

  async renameFileSrc(path, name, newName, srcDir, srcFile) {
    let url = this.filesUrl + srcFile.id;
    let fetchPromise = await fetch(url, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({name: newName}),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`renameFileSrc(${path},${name},${newName},...) failed: ${await response.text()}`);
  }


  async putFileSrc(path, name, data, dir, file) {
    let CHUNK_SIZE = 5 * 1024 * 1024;

    if (!file) {
      // Won't exist if creating, so create new empty file with metadata and get its id from the response.
      let response = await fetch(this.filesUrl, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + this.tokens.access_token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: name,
          parents: [`${dir.id}`],
        }),
      });
      if (!response.ok) err(`GDrive putFileSrc(${path},${name},...)`, await response.text());
      file = await response.json();
    }

    let response;
    if (data.byteLength > CHUNK_SIZE) {
      // Resumable upload. Every response must be checked: an unnoticed failed chunk
      // would leave a stale or truncated file on Drive while the save "succeeds".
      let sessionResponse = await fetch(this.uploadUrl + file.id + "?uploadType=resumable", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer " + this.tokens.access_token,
          "Content-Length": "0",
        },
      });
      let uploadUrl = sessionResponse.ok && sessionResponse.headers.get("Location");
      if (!uploadUrl) err(`GDrive putFileSrc(${path},${name},...)`, `upload session: ${await sessionResponse.text()}`);

      for (let offset = 0; offset < data.byteLength; offset += CHUNK_SIZE) {
        let chunk = data.slice(offset, Math.min(offset + CHUNK_SIZE, data.byteLength));
        let endByte = offset + chunk.byteLength - 1;

        response = await fetch(uploadUrl, {
          method: "PUT",
          headers: {
            "Content-Length": chunk.byteLength,
            "Content-Range": `bytes ${offset}-${endByte}/${data.byteLength}`,
          },
          body: chunk,
        });
        // 308 (Resume Incomplete): more chunks expected; 200/201: complete
        let last = endByte + 1 >= data.byteLength;
        if (last ? !response.ok : response.status != 308)
          err(`GDrive putFileSrc(${path},${name},...)`, `chunk at ${offset}: ${response.status} ${await response.text()}`);
      }
    } else {
      response = await fetch(this.uploadUrl + file.id + "?uploadType=media", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer " + this.tokens.access_token,
          "Content-Type": "application/octet-stream",
        },
        body: data,
      });
      if (!response.ok) err(`GDrive putFileSrc(${path},${name},...)`, await response.text());
    }
    // Get updated file metadata from response and update cache
    let updatedFile = await response.json();
    if (dir && dir.files && dir.files[file.name]) {
      dir.files[file.name] = {
        id: updatedFile.id,
        name: updatedFile.name,
        size: updatedFile.size || data.byteLength,
        created: updatedFile.createdTime,
        modified: updatedFile.modifiedTime
      };
    }
  }

  async trashFileSrc(path, name, dir, file) {
    let url = this.filesUrl + file.id;
    let fetchPromise = await fetch(url, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ trashed: true}),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`trashFileSrc(${path},${name},...) failed: ${await response.text()}`);
  }
}

/**
class DbxSrc (i.e. Dropbox)
**/
class DbxSrc extends CachedSrc {
  source = Score.sources.dbx;
  authUrl = "https://www.dropbox.com/oauth2/authorize";
  extraAuthParams = "&token_access_type=offline";
  clientId = "erqcrdytyixn6h7";
  scopes = "files.content.write files.content.read";
  tokenUrl = "https://api.dropbox.com/oauth2/token/";

  filesUrl = "https:/\/api.dropboxapi.com/2/files/";
  contentUrl = "https:/\/content.dropboxapi.com/2/files/"; // for upload and download

  constructor() {
    super();
  }

  putCache(path, data) {
    super.putCache(path, data);
    let cache = this.cache;
    for (let obj of data) {
      if (obj[".tag"] == "folder") {
        let subPath = pathJoin(path, obj.name);
        cache[subPath] = {
          isDir: true,
          name: obj.name,
          id: obj.id,
          created: 0,
          modified: 0,
          ts: 0,
          dirs: {},
          files: {},
        };
        cache[path].dirs[obj.name] = cache[subPath];
      } else
        cache[path].files[obj.name] = {
          isDir: false,
          name: obj.name,
          id: obj.id,
          created: Date.parse(obj.client_modified),
          modified: Date.parse(obj.server_modified),
          size: obj.size,
        };
    }
    return cache[path];
  }

  async getDirSrc(path, dir) {
    let uri = this.filesUrl + "list_folder";
    let entries = [];
    let cursor = null;
    for (;;) {
      let fetchPromise = await fetch(uri, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + this.tokens.access_token,
          "Content-Type": "application/json",
        },
        body: cursor ? JSON.stringify({cursor: cursor}) : JSON.stringify({path: path}),
      });
      let response = await fetchPromise;
      if (!response.ok) err(`getDirSrc(${path},${dir}})`, await response.text());
      let responseJson = await response.json();
      entries.push(...responseJson.entries);
      if (!responseJson.has_more) return entries;
      if (!cursor) uri += "/continue";
      // Each page of results returns the cursor for the next page; reusing the first cursor would
      // fetch the same page forever.
      cursor = responseJson.cursor;
    }
  }

  async putDirSrc(path, name, srcDir) {
    let uri = this.filesUrl + "create_folder_v2";
    let fetchPromise = await fetch(uri, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({path: path + "/" + name}),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`putDirSrc(${path},${name},...})`, await response.text());
  }

  async renameDirSrc(path, name, newName, srcDir, srcSubDir) {
    let uri = this.filesUrl + "move_v2";
    let fetchPromise = await fetch(uri, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from_path: `${path}/${name}`,
        to_path: `${path}/${newName}`,
      }),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`renameDirSrc(${path},${name},${newName})`, await response.text());
  }

  async trashDirSrc(path, name, parentDir, dir) {
    let url = this.filesUrl + "delete_v2";
    let fetchPromise = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({path: path + "/" + name}),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`trashDirSrc(${path},${name},...)`, await response.text());
  }

  async getFileSrc(path, name, dir, file) {
    let url = this.contentUrl + "download";

    let fetchPromise = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Dropbox-API-Arg": JSON.stringify({ path: file.id }),
      },
    });
    let response = await fetchPromise;
    if (!response.ok) err(`GetFileSrc(${path},${name},...)`, await response.text());
    return await response.arrayBuffer();
  }

  async putFileSrc(path, name, data, dir, file) {
    let url = this.contentUrl + "upload_session/start";
    // get session_id
    let fetchPromise = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/octet-stream",
      },
    });
    let response = await fetchPromise;
    if (!response.ok) err(`putFileSrc(${path},${name},...)`, await response.text());
    let session_id = (await response.json()).session_id;
    // upload file in slices, from a view of exactly data's bytes (data may be an ArrayBuffer,
    // or a view that doesn't start at its buffer's beginning)
    let bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    let maxSliceLen = 5 * 1024 * 1024;
    let remaining = data.byteLength;
    let sliceLen = Math.min(remaining, maxSliceLen);
    url = this.contentUrl + "upload_session/append_v2";
    let cursor = 0;
    while (remaining > sliceLen) {
      fetchPromise = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + this.tokens.access_token,
          "Content-Type": "application/octet-stream",
          "Dropbox-API-Arg": JSON.stringify({cursor: {offset:cursor, session_id:session_id}}),
        },
        body: bytes.subarray(cursor, cursor + sliceLen),
      });
      response = await fetchPromise;
      if (!response.ok) err(`putFileSrc(${path},${name},...)`, await response.text());
      remaining -= sliceLen;
      cursor += sliceLen;
      sliceLen = Math.min(remaining, maxSliceLen);
    }
    // commit (includes last (or only) slice
    url = this.contentUrl + "upload_session/finish";
    fetchPromise = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/octet-stream",
        "Dropbox-API-Arg": JSON.stringify({
          commit: {
            mode: "overwrite",
            path: path + "/" + name,
          },
          cursor: {
            offset: cursor,
            session_id: session_id,
          },
        }),
      },
      body: bytes.subarray(cursor, cursor + sliceLen),
    });
    response = await fetchPromise;
    if (!response.ok) err(`putFileSrc(${path},${name},...)`, await response.text());
  }

  async renameFileSrc(path, name, newName, srcDir, srcFile) {
    let uri = this.filesUrl + "move_v2";
    let fetchPromise = await fetch(uri, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from_path: `${path}/${name}`, to_path: `${path}/${newName}` }),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`renameFileSrc(${path},${name},${newName})`, await response.text());
  }

  async trashFileSrc(path, name, dir, file) {
    let url = this.filesUrl + "delete_v2";
    let fetchPromise = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ path: `${path}/${name}` }),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`trashFileSrc(${path},${name},...)`, await response.text());
  }
}

/**
class ODriveSrc (i.e. Microsoft OneDrive)
**/
class ODriveSrc extends CachedSrc {
  source = Score.sources.odrive;
  clientId = "b81faf82-539b-4759-bcc9-8fdac6c7ceba";
  authUrl = "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize";
  tokenUrl = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
  scopes = "Files.ReadWrite.All offline_access";
  filesUrl = "https://graph.microsoft.com/v1.0/me/drive/";

  constructor() {
    super();
    this.tokens = null;
  }


  putCache(path, data) {
    super.putCache(path, data);
    let cache = this.cache;
    for(let obj of data) {
      if (obj.folder) {
        let subPath = pathJoin(path, obj.name);
        cache[subPath] = {
          isDir: true,
          name: obj.name,
          id: obj.id,
          created: Date.parse(obj.createdDateTime),
          modified: Date.parse(obj.lastModifiedDateTime),
          ts: 0,
          dirs: {},
          files: {},
        };
        cache[path].dirs[obj.name] = cache[subPath];
      } else
        cache[path].files[obj.name] = {
          isDir: false,
          name: obj.name,
          id: obj.id,
          created: Date.parse(obj.createdDateTime),
          modified: Date.parse(obj.lastModifiedDateTime),
          size: obj.size,
        };
    };
    return cache[path];
  }

  async getDirSrc(path, dir) {
    // Listings are paged (200 items by default): follow @odata.nextLink to the end.
    let url = this.filesUrl + `${path == "" ? "root" : "items/" + dir.id}/children`;
    let entries = [];
    while (url) {
      let response = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: "Bearer " + this.tokens.access_token,
        },
      });
      if (!response.ok) err(`getDirSrc(${path},${dir}) failed: ${await response.text()}`);
      let json = await response.json();
      entries.push(...json.value);
      url = json["@odata.nextLink"];
    }
    return entries;
  }

  async putDirSrc(path, name, srcDir) {
    let url = this.filesUrl + (srcDir.id == "root" ? "root" : "items/" + srcDir.id) + "/children";
    let fetchPromise = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: name,
        folder: {},
        "@microsoft.graph.conflictBehavior": "fail",
      }),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`putDirSrc(${path},${name},...) failed: ${await response.text()}`);
  }

  async renameDirSrc(path, name, newName, srcDir, srcSubDir) {
    let url = this.filesUrl + "items/" + srcSubDir.id;
    let fetchPromise = await fetch(url, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: newName }),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`renameDirSrc(${path},${name},${newName},...) failed: ${await response.text()}`);
  }

  async trashDirSrc(path, name, parentDir, dir) {
    let url = this.filesUrl + "items/" + dir.id;
    let fetchPromise = await fetch(url, {
      method: "DELETE",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
      },
    });
    let response = await fetchPromise;
    if (!response.ok) err(`trashDirSrc(${path},${name},...) failed: ${await response.text()}`);
  }

  async getFileSrc(path, name, dir, file) {
    let url = this.filesUrl + "items/" + file.id + "/content";
    let fetchPromise = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
      },
    });
    let response = await fetchPromise;
    if (response.ok) return await response.arrayBuffer();
    err(`getFileSrc(${path},${name},...) failed: ${await response.text()}`);
  }

  async putFileSrc(path, name, data, dir, file) {
    let url = file?.id
        ? this.filesUrl + "items/" + file.id + "/createUploadSession"
        : this.filesUrl + "items/" + dir.id + ":/" + name + ":/createUploadSession";
    // get upload session url
    let fetchPromise = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      // Doesn't seem to work if "item" is the only field defined. Onedrive API bug?
      body: JSON.stringify({"name": name, "item":{"@microsoft.graph.conflictBehavior":"replace"}}),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`putFileSrc(${path},${name},...)`, await response.text());
    let uploadUrl = (await response.json()).uploadUrl;
    // Make a view of exactly data's bytes. data may be an ArrayBuffer, or a view that doesn't
    // start at the beginning of its buffer.
    let bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    let maxSliceLen = 5 * 1024 * 1024;
    let dataLen = data.byteLength;
    let remaining = dataLen;
    let sliceLen = Math.min(remaining, maxSliceLen);

    for (let cursor = 0; remaining > 0; ) {
      let slice = bytes.subarray(cursor, cursor + sliceLen);

      let fetchPromise = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Length": sliceLen,
          "Content-Range": `bytes ${cursor}-${cursor + sliceLen - 1}/${dataLen}`,
          "Content-Type": "application/pdf",
        },
        body: slice,
      });
      let response = await fetchPromise;
      if (!response.ok) err(`putFileSrc(${path},${name},...) failed: ${await response.text()}`);
      remaining -= sliceLen;
      cursor += sliceLen;
      sliceLen = Math.min(remaining, maxSliceLen);
    }
  }

  async renameFileSrc(path, name, newName, srcDir, srcFile) {
    let url = this.filesUrl + "items/" + srcFile.id;
    let fetchPromise = await fetch(url, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: newName }),
    });
    let response = await fetchPromise;
    if (!response.ok) err(`renameFileSrc(${path},${name},${newName},...) failed: ${await response.text()}`);
  }

  async trashFileSrc(path, name, dir, file) {
    let url = this.filesUrl + "items/" + file.id;
    let fetchPromise = await fetch(url, {
      method: "DELETE",
      headers: {
        Authorization: "Bearer " + this.tokens.access_token,
      },
    });
    let response = await fetchPromise;
    if (!response.ok) err(`trashFileSrc(${path},${name},...) failed: ${await response.text()}`);
  }
}

/**
class UrlSrc (i.e. WWW/URL - extension only)
  Handles opening PDFs from URLs. Only available when running as extension.
  The actual fetch logic is in ext.js; this class just provides the FileSrc interface.
**/
class UrlSrc extends FileSrc {
  source = Score.sources.url;

  async getFile(path, name) {
    // For URL source, path is the full URL
    // Delegate to extension's fetchPdfFromUrl if available
    if (window.fetchPdfFromUrl) {
      await window.fetchPdfFromUrl(path);
      // fetchPdfFromUrl creates the score directly, so throw to abort the caller's flow
      throw { handled: true };
    } else {
      throw new Error("URL source is only available in the browser extension");
    }
  }
}

let openLocal = async (file) => {
  // Open @file (a File) as the score, unless the user keeps unsaved changes. created: is 0,
  // because the browser api doesn't give us a creation date on the file object
  if (!await checkUnsaved()) return;
  try {
    let score = await new Score().init(Score.sources.local, null, file.name, await file.arrayBuffer());
    Score.visit(score, { size: file.size, created: 0, modified: file.lastModified });
    toast("File opened");
  } catch (error) {
    if (!error.handled) dialog(`Error opening file <i translate="no">${escapeHtml(file.name)}</i><br>${escapeHtml(error.message || error)}`);
  }
};

// A pdf dropped anywhere in the tab opens it (or, on the Merge cell, arms it), and a png or jpeg dropped on a page is added
// to it, centered on the drop point (the Local tab's own drop is already handled). Nothing
// else dropped makes the browser navigate away from PODIUM.
listen(window, "dragover", (e) => e.preventDefault());
listen(window, "drop", async (e) => {
  let file = e.dataTransfer.files[0];
  if (e.defaultPrevented || !file) return e.preventDefault();
  e.preventDefault();
  if (file.type == "application/pdf") {
    // A pdf dropped on the Page ring's Merge cell is the pdf to merge, as if chosen in Merge's
    // panel. Dropped anywhere else, it's opened.
    if (e.target.closest(".Menu__cell")?.dataset.key != "page/merge") return openLocal(file);
    if (!_menu_.rings.page.cells.merge.enabled) return; // Same rule as for a tap: see Score.activate.
    let data = await checkMergePdf(await file.arrayBuffer());
    return data && activateMerge(data, file.name);
  }
  // An image goes on the topmost page under the drop point. Layouts stack pages: a Book, for
  // one, keeps the pages either side under the one shown.
  let pg = document.elementsFromPoint(e.clientX, e.clientY).find((elm) => elm.pg)?.pg;
  if (!pg || !["image/png", "image/jpeg"].includes(file.type)) return;
  let at = pg.canvas.getPointer(e);
  let img = await _menu_.imageObj(await bytesToBase64DataUrl(await file.arrayBuffer(), file.type), pg.width, pg.height);
  img.set({ left: at.x - img.getScaledWidth() / 2, top: at.y - img.getScaledHeight() / 2 });
  pg.canvas.add(img);
  img.clampToPage(); // placed wholly on the page, see canvas.js
  pg.canvas.requestRenderAll();
  pg.pushState();
  _score_.setDirty(true);
});

// The classes LocalFileView, FileListView, FileSystemView implement the gui elements displayed
// in the File panel's tabs:

/**
class LocalFileView:
   Since browser's give very limited access to the local file
   system, the LocalFileView is nothing more than a mechanism
   for invoking the Browser's built in load/save file interface,
   including drag/drop.
**/
class LocalFileView {
  static css = css(
    "LocalFileView",
    `
    .Local {
      display:flex;
      flex-direction: column;
      align-items:center;
    }
    .Local__line {
      margin-top:2em;
    }
  `
  );

  constructor(panel) {
    this.panel = panel;
    this.mode = panel.mode;
    this.source = Score.sources.local;
    this.src = FileSrc.get("Local");

    // Check if we should auto-open picker (1-click mode)
    let tabMode = localStorage.getItem('podium-local-tab-mode') || '2-click'

    if (this.mode == "save") {
      this.elm = helm(`
        <div class="Local">
          <div class="Local__line"> ${iconSvg("Save", { style: "width:3em;height:3em;" })}</div>
          <div  class="Local__line"><b>Tap To Show Save File Picker</b></div>
        </div>`);
      listen(this.elm, "pointerup", async (e) => this.putFile());
      return;
    }

    this.elm = helm(`
     <div data-tag="local" class="Local" >
        <div class="Local__line"> ${iconSvg("Open", { style: "width:3em;height:3em;" })}</div>
        <div  class="Local__line"><b>Click to Show Open File Picker</b></div>
        <div class="Local__line">${_mobile_ ? "" : "<b>&mdash; or &mdash;<b>"}</div>
        <div class="Local__line">${_mobile_ ? "" : "<b>Drop Score File</b>"}</div>
     </div>`);

    // Add input elm after DOM creation
    let inputElm = document.createElement('input');
    inputElm.type = 'file';
    inputElm.setAttribute('data-tag', 'dialog');
    inputElm.draggable = true;
    inputElm.style.visibility = 'hidden';
    // the input element's "accept" attribute is different for "copy" and "open" modes.
    inputElm.accept = this.mode == "copy" ? "image/jpeg, image/png" : ".pdf, application/pdf";
    this.elm.appendChild(inputElm);


    Object.assign(this, dataIndex("tag", this.elm));

    listen(this.local, "dragover", (e) => e.preventDefault());

    listen(this.local, ["cancel", "click", "drop", "change"], async (e) => {
      e.preventDefault();
      let file = null;
      switch (e.type) {
        case "click":
          localStorage.setItem('podium-local-tab-mode', '1-click');
          this.showPicker();
          break;
        case "cancel":
          localStorage.setItem('podium-local-tab-mode', '2-click');
          break;
        case "drop":
          file = e.dataTransfer.items[0].getAsFile();
          break;
        case "change":
          file = e.target.files[0];
          e.target.value = null; // required to be able to reload same file
          break;
      }
      if (file) {
        // visitUpdate is used as 2nd argument to Score.visit. In it, we set created: to 0,
        // because browser api doesn't give us a creation date on the file object
        let visitUpdate = { size: file.size, created: 0, modified: file.lastModified };
        if (this.mode == "copy") {
          await _menu_.setPasteObj(await bytesToBase64DataUrl(await file.arrayBuffer(), file.type), file.type);
          Score.visit({ source:Score.sources.local, name:file.name, path:"n/a"}, visitUpdate);
          toast("File opened");
        }
        else if (this.mode == "merge") {
          let data = await checkMergePdf(await file.arrayBuffer());
          if (!data) return;
          activateMerge(data, file.name);
        }
        else await openLocal(file);
        this.panel.hide();
      }
    });
  }

  async select() {
    // The picker will "auto trigger" when tab is selected iff we're in
    // 1-click "mode". The mode is remembered based on user's previous action.
    let tabMode = localStorage.getItem('podium-local-tab-mode') || '2-click';

    if (tabMode == '1-click' && this.mode != 'save') {
      // Auto-trigger picker for open mode
      delay(5, () => this.showPicker());
    }
  }

  showPicker() {
    // Open the native file picker. It requires the transient activation of a user
    // gesture, which a browser (notably Safari) may consider expired by the time a
    // deferred call runs (see select()). Then nothing opens; the user can still tap
    // to pick, so that's not an error.
    try { this.dialog.showPicker(); }
    catch (err) { if (err.name != "NotAllowedError" && err.name != "InvalidStateError") throw err; }
  }

  async putFile() {
    let score = _score_;
    try {
      _shade_.show("Saving file");
      _shade_.onCancel = () => { throw new Error() };

      score.source = Score.sources.local;
      let data = await score.toPdf();

      // Get file handle. MUST be called from a user gesture context.
      // Although toPdf is async, it usually completes quickly enough to 
      // preserve the gesture for the file picker.
      let handle = await this.src.getFileHandle(score.name);

      let { name, modified } = await this.src.putFile(score.path, score.name, data, handle);
      score.fileHandle = handle; // remember for future quick-saves
      score.update({ source: this.source, name: name, path: null });
      Score.visit(score, { size: data.length, modified: modified });
      score.setDirty(false);
      toast("File saved");
    } catch (error) {
      if (error.originalData) {
        dialog(`${escapeHtml(error.message)}<br><br>Save original PDF instead (without Podium modifications)?`,
          { Save: { svg: "Save" }, Cancel: { svg: "Cancel" } }, async (e, prop, tag, args) => {
            args.close();
            if (tag == "Save") {
              try {
                _shade_.show("Saving original file");
                let data = error.originalData;
                // Since toPdf failed, we never got a handle. Request one now.
                let handle = await this.src.getFileHandle(score.name);
                let { name, modified } = await this.src.putFile(score.path, score.name, data, handle);
                score.fileHandle = handle;
                score.update({ source: this.source, name: name, path: null });
                Score.visit(score, { size: data.length, modified: modified });
                score.setDirty(false);
                toast("Original file saved");
              } catch (err) {
                errDialog(err, "Failed to save original file to local storage");
              } finally {
                _shade_.hide();
              }
            }
          }
        );
      } else if (error.name != 'AbortError') {
        errDialog(error, "Failed to save file to local storage");
      }
    } finally {
      _shade_.hide();
      this.panel.hide();
      _shade_.onCancel = null;
    }
  }
}

/**
class CameraView
  The Camera tab of the Copy and Merge panels: the camera's live picture, with a
  shutter button over it. The panels offer the tab only if the device has a camera
  (see CameraView.present and OpenPanel.offerCamera in panel.js).

  In Copy, a tap on the shutter puts a still of the picture in the paste buffer,
  just as opening an image file in the Local tab does, and closes the panel.

  In Merge, each tap adds a still, a "shot", to a strip below the picture, so a
  run of pages can be photographed one after another. A tap on a shot in the strip
  removes it. The strip's Merge button makes the shots into a pdf of one page per
  shot, each page the shot's own shape, and hands that to the Merge cell as if it
  were a pdf file that had been opened (see toPdf). From there, merging is as for
  any pdf: the user taps the page to merge at, and the Merge dialog asks which pages.
  The shots are kept on the Merge cell (cell.shots) until they're merged, so closing
  the panel by mistake doesn't lose them: the next Merge panel shows them again.

  Two buttons sit over the top of the picture, in both panels. At the left, the
  mode cycles Color, Grey and Scan (see develop): Scan makes a photo of a page look
  like a photocopy, the paper white and the ink black. At the right, the guide
  cycles None, Grid and Page (see paintGuide). Grid lays thin lines over the whole
  picture, two across and two down at its thirds, to help hold the page square-on
  with its staves level; it's only on the screen, never in the still. Page shows a
  frame in the shape of the score's pages, with the same lines inside it, and a
  still keeps only what's inside the frame: a page photographed to fit the frame
  becomes a page the shape of the score's own, so merging it doesn't change the
  score's frame (see class Pg in score.js). The live picture shows the mode
  roughly, by a CSS filter; the still is worked on pixel by pixel. Both settings are
  remembered in localStorage ("podium-camera-mode" and "podium-camera-guide").

  The camera runs only while the tab is showing. select() turns it on and deselect()
  turns it off; the panel calls deselect() when it's hidden, so the camera's light
  never stays on behind a closed panel.

  The camera chosen is remembered in localStorage ("podium-camera") by its deviceId
  and its name (label). The id is what the browser asks for, but some browsers
  (Safari) give a camera a new id each session, so the name is the fallback. On a
  first visit, the back camera ("environment") is asked for, as the one a tablet
  would point at a page. This choice is kept apart from the Review tool's, which
  wants the camera facing the player.
**/
class CameraView {
  static css = css(
    "CameraView",
    `
    /* A tab's face is as tall as the whole panel, header included, so the picture
       is made shorter by the room the panel's header and its row of tabs take, to
       end at the panel's bottom. The Recent tab's list does the same, by the same
       amount (see .Flv-list__frame). */
    .Camera {
      position: relative;
      display: flex;
      flex-direction: column;
      width: 100%;
      height: calc(100% - 6.5em);
      background: #000;
      overflow: hidden;
    }
    /* The picture, with what's laid over it, takes what room the strip leaves. It
       clips, so the dimming around the Page guide (.Camera__guide-page) stays on it. */
    .Camera__view {
      position: relative;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    /* Merge's strip of shots, with the Merge button at its right end. The shots
       scroll sideways when there are more than fit. */
    .Camera__strip {
      display: flex;
      align-items: center;
      height: 5em;
      padding: 0 .4em;
      gap: .4em;
      background: var(--panel-bg);
    }
    .Camera__shots {
      display: flex;
      flex: 1;
      gap: .4em;
      height: 4.2em;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .Camera__shots::-webkit-scrollbar {
      display: none;
    }
    .Camera__shots-empty {
      align-items: center;
      color: var(--label-color);
      font-size: var(--font-size-sm);
    }
    .Camera__shot {
      position: relative;
      flex: none;
      height: 100%;
    }
    .Camera__shot img {
      height: 100%;
      border-radius: .2em;
      pointer-events: none;
    }
    /* The x on each shot says that a tap removes it. */
    .Camera__shot::after {
      content: "\\00d7";
      position: absolute;
      top: .1em;
      right: .1em;
      width: 1.1em;
      height: 1.1em;
      line-height: 1em;
      text-align: center;
      border-radius: 50%;
      background: #0008;
      color: #fff;
    }
    .Camera__video {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    /* A white ring around a see-through disc, as on a phone's camera, which shows
       against any picture behind it. */
    .Camera__shutter {
      position: absolute;
      left: 50%;
      bottom: 1em;
      width: 4em;
      height: 4em;
      margin-left: -2em;
      box-sizing: border-box;
      border-radius: 50%;
      border: .3em solid #fff;
      background: #fff6;
      box-shadow: 0 0 .4em #0008;
    }
    .Camera__shutter:active {
      background: #fff;
    }
    /* Until the camera's picture is showing, there's nothing to take. */
    .Camera__shutter-off {
      opacity: .3;
      pointer-events: none;
    }
    .Camera__flash {
      position: absolute;
      inset: 0;
      background: #fff;
      opacity: 0;
      pointer-events: none;
    }
    .Camera__picker {
      position: absolute;
      top: .6em;
      left: 50%;
      transform: translateX(-50%);
      width: 14em;
    }
    .Camera__message {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 2em;
      text-align: center;
      color: #fff;
    }
    .Camera__message a {
      color: #fff;
    }
    /* The live picture's rough likeness of the mode (see develop for the real thing). */
    .Camera__video-grey {
      filter: grayscale(1);
    }
    .Camera__video-scan {
      filter: grayscale(1) contrast(1.7) brightness(1.15);
    }
    /* The mode and Guide buttons, at the picture's top corners, either side of the
       camera drop-down. The row itself lets taps through to the picture. */
    .Camera__controls {
      position: absolute;
      top: .6em;
      left: .6em;
      right: .6em;
      display: flex;
      justify-content: space-between;
      pointer-events: none;
    }
    .Camera__controls > * {
      pointer-events: auto;
    }
    /* The grid lies over the picture itself, not the black bars beside it. Its
       lines are white, edged with a dark shadow, so they show against white paper
       as well as a dark room. */
    .Camera__guide {
      position: absolute;
      pointer-events: none;
    }
    .Camera__guide > div {
      position: absolute;
      background: #fffc;
      box-shadow: 0 0 1px 1px #0005;
    }
    .Camera__guide-across {
      left: 0;
      right: 0;
      height: 1px;
    }
    .Camera__guide-down {
      top: 0;
      bottom: 0;
      width: 1px;
    }
    /* The Page guide's frame: a white outline, with the picture outside it dimmed,
       as that part isn't kept. */
    .Camera__guide-page {
      box-sizing: border-box;
      border: .15em solid #fff;
      box-shadow: 0 0 0 100vmax #0005;
    }
  `
  );

  // A still's longer side, in pixels, at most. A camera's full picture can be
  // 4000px or more, which would add megabytes to the score for each still, and is
  // far more than a page needs to look sharp.
  static maxSide = 2000;

  // The modes, in the order the mode button cycles through them (see develop).
  static modes = ["Color", "Grey", "Scan"];

  // The guides, in the order the guide button cycles through them (see paintGuide).
  static guides = ["None", "Grid", "Page"];

  static async present() {
    // Resolve to whether the device has a camera, as far as the browser will say
    // without asking permission: enumerateDevices() lists a camera before
    // permission is given, only without its name. There's no mediaDevices at all
    // on a page that isn't secure (https), and then there's no camera to offer.
    try {
      let devices = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
      return devices.some((device) => device.kind == "videoinput");
    } catch (err) {
      return false;
    }
  }

  constructor(panel) {
    this.panel = panel;
    this.elm = helm(`
      <div class="Camera">
        <div class="Camera__view">
          <video data-tag="video" class="Camera__video" playsinline autoplay></video>
          <div data-tag="guide" class="Camera__guide void">
            <div class="Camera__guide-across" style="top:33.33%"></div>
            <div class="Camera__guide-across" style="top:66.67%"></div>
            <div class="Camera__guide-down" style="left:33.33%"></div>
            <div class="Camera__guide-down" style="left:66.67%"></div>
          </div>
          <div data-tag="flash" class="Camera__flash"></div>
          <div data-tag="message" class="Camera__message void"></div>
          <div data-tag="controls" class="Camera__controls">
            <div data-tag="modeButton"></div>
            <div data-tag="guideButton"></div>
          </div>
          <div data-tag="picker" class="Camera__picker void"></div>
          <div data-tag="shutter" class="Camera__shutter Camera__shutter-off" title="Take a photo"></div>
        </div>
        <div data-tag="strip" class="Camera__strip void">
          <div data-tag="shots" class="Camera__shots"></div>
          <div data-tag="mergeButton"></div>
        </div>
      </div>`);
    Object.assign(this, dataIndex("tag", this.elm));
    // In the Merge panel, shots collect in the strip (see the class comment).
    this.multi = panel.mode == "merge";
    if (this.multi) {
      this.strip.classList.remove("void");
      let button = new ButtonGroup({}, { Merge: { svg: "Merge" } }, () => this.toPdf());
      this.mergeButton.replaceWith(button.elm);
      this.mergeButton = button.elm;
      this.paintShots();
      panel.listeners.push(listen(this.shots, "pointerup", (e) => {
        let elm = e.target.closest(".Camera__shot");
        if (elm) this.removeShot([...this.shots.children].indexOf(elm));
      }));
    }
    // iOS plays a video inline, without being asked by a tap, only if it's muted.
    // The camera's stream has no sound anyway (see start).
    this.video.muted = true;
    this.stream = null;
    // Counts the starts and stops of the camera. A start that's still waiting for
    // the camera when the tab is left (or chosen again) finds the count changed,
    // and turns off the camera it gets instead of showing it.
    this.turn = 0;
    panel.listeners.push(
      listen(this.video, "playing", () => {
        if (this.stream) this.shutter.classList.remove("Camera__shutter-off");
        this.paintGuide(); // Only now is the picture's size known.
      }),
      listen(this.shutter, "pointerup", () => this.snap()),
      listen(window, "resize", () => this.paintGuide())
    );

    // The mode button shows the current mode; a tap moves it on to the next.
    this.settings = {
      mode: localStorage.getItem("podium-camera-mode") || "Color",
      guide: localStorage.getItem("podium-camera-guide") || "None",
    };
    if (!CameraView.modes.includes(this.settings.mode)) this.settings.mode = "Color";
    if (!CameraView.guides.includes(this.settings.guide)) this.settings.guide = "None";
    let modes = new ButtonGroup(this.settings, Object.fromEntries(CameraView.modes.map((mode) =>
      [mode, { svg: mode + " Mode", toggle: "mode" }])), (_e, _prop, tag) => {
      let modeList = CameraView.modes;
      this.settings.mode = modeList[(modeList.indexOf(tag) + 1) % modeList.length];
      localStorage.setItem("podium-camera-mode", this.settings.mode);
      modes.refresh();
      this.paintMode();
    });
    this.modeButton.replaceWith(modes.elm);
    // The guide button likewise shows the current guide, and a tap moves it on.
    let guides = new ButtonGroup(this.settings, Object.fromEntries(CameraView.guides.map((guide) =>
      [guide, { svg: "Camera " + guide, toggle: "guide" }])), (_e, _prop, tag) => {
      let guideList = CameraView.guides;
      this.settings.guide = guideList[(guideList.indexOf(tag) + 1) % guideList.length];
      localStorage.setItem("podium-camera-guide", this.settings.guide);
      guides.refresh();
      this.paintGuide();
    });
    this.guideButton.replaceWith(guides.elm);
    this.paintMode();
  }

  select() {
    // The tab was chosen, or the panel was shown again with this tab chosen.
    if (!this.stream) this.start();
    return false;
  }

  deselect() {
    // The tab was left, or the panel hidden: turn the camera off.
    this.turn++;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.shutter.classList.add("Camera__shutter-off");
  }

  paintMode() {
    // Show the mode on the live picture, roughly (see the CSS above).
    let mode = this.settings.mode;
    this.video.classList.toggle("Camera__video-grey", mode == "Grey");
    this.video.classList.toggle("Camera__video-scan", mode == "Scan");
  }

  pageRect() {
    // The Page guide's frame, in the video's own pixels: the largest rectangle in the
    // shape of the score's pages (its frame: see class Pg in score.js) that fits in
    // the picture with a margin of 3% all round, centered. The margin leaves room to
    // see the page's edges inside the frame.
    let { videoWidth: vw, videoHeight: vh } = this.video;
    let shape = (_score_?.maxWidth || 612) / (_score_?.maxHeight || 792); // width / height; Letter without a score
    let width = Math.min(vw * 0.94, vh * 0.94 * shape), height = width / shape;
    return { x: (vw - width) / 2, y: (vh - height) / 2, width, height };
  }

  keptRect() {
    // The part of the picture a still keeps, in the video's own pixels (see snap):
    // what's inside the frame with the Page guide, else all of it.
    let { videoWidth: width, videoHeight: height } = this.video;
    return this.settings.guide == "Page" ? this.pageRect() : { x: 0, y: 0, width, height };
  }

  paintGuide() {
    // Show the guide over the picture, or hide it. The guide's lines are at the
    // thirds of its box, which is the kept part of the picture (see keptRect): all
    // of it for Grid, the frame for Page. The picture is scaled to fit the video
    // element and centered in it (object-fit: contain), with black bars at its sides
    // or above and below, so the box is placed by the same scale and offset.
    let { videoWidth: vw, videoHeight: vh, clientWidth: ew, clientHeight: eh } = this.video;
    let guide = this.settings.guide;
    let show = guide != "None" && vw > 0 && ew > 0;
    this.guide.classList.toggle("void", !show);
    if (!show) return;
    this.guide.classList.toggle("Camera__guide-page", guide == "Page");
    let scale = Math.min(ew / vw, eh / vh);
    let left = (ew - vw * scale) / 2, top = (eh - vh * scale) / 2;
    let { x, y, width, height } = this.keptRect();
    Object.assign(this.guide.style, {
      left: left + x * scale + "px",
      top: top + y * scale + "px",
      width: width * scale + "px",
      height: height * scale + "px",
    });
  }

  static develop(canvas, mode) {
    // Work @canvas's picture over for @mode, in place. Color leaves it as it is.
    // Grey keeps only each pixel's brightness (its luminance, as the eye weighs red,
    // green and blue). Scan makes a photo of a page look like a photocopy:
    //   1. The paper's brightness is found region by region: the picture is cut into
    //      a grid of cells, and a cell's paper is its 90th-percentile brightness,
    //      since most of any part of a page is paper, even among the notes. A cell's
    //      paper is then raised to the brightest of its neighbors', so a cell crowded
    //      with ink still finds the paper around it.
    //   2. Each pixel's brightness is divided by its paper's, which is smoothly
    //      interpolated between the cells' centers. That evens out a shadow across
    //      the page, or a lamp's yellow: paper comes out near 1, ink well below.
    //   3. That's mapped to black and white with a ramp: below 0.45 of the paper's
    //      brightness is black, above 0.78 white, and between is grey, which keeps
    //      the ink's edges smooth. A white point well below 1 also clears the
    //      speckle that a camera's noise makes in a shadow, where the paper is dim.
    if (mode != "Grey" && mode != "Scan") return;
    let { width, height } = canvas;
    let context = canvas.getContext("2d");
    let image = context.getImageData(0, 0, width, height), data = image.data;
    let lum = new Uint8ClampedArray(width * height);
    for (let i = 0, j = 0; j < lum.length; i += 4, j++)
      lum[j] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    let out = lum;
    if (mode == "Scan") {
      // 1. The grid of the paper's brightness, about 40 cells across the longer side.
      let cell = Math.max(8, Math.round(Math.max(width, height) / 40));
      let cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
      let paper = new Float32Array(cols * rows);
      let histogram = new Uint32Array(256);
      for (let row = 0; row < rows; row++)
        for (let col = 0; col < cols; col++) {
          histogram.fill(0);
          let x1 = Math.min(width, (col + 1) * cell), y1 = Math.min(height, (row + 1) * cell), count = 0;
          for (let y = row * cell; y < y1; y++)
            for (let x = col * cell; x < x1; x++, count++) histogram[lum[y * width + x]]++;
          let rank = count * 0.9, level = 0;
          for (let sum = 0; level < 255 && (sum += histogram[level]) < rank; level++);
          paper[row * cols + col] = level;
        }
      let raised = new Float32Array(paper.length);
      for (let row = 0; row < rows; row++)
        for (let col = 0; col < cols; col++) {
          let most = 0;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              let r = row + dy, c = col + dx;
              if (r >= 0 && r < rows && c >= 0 && c < cols) most = Math.max(most, paper[r * cols + c]);
            }
          raised[row * cols + col] = Math.max(most, 1); // Never 0: it's divided by.
        }
      // 2 and 3. Each pixel against its paper, interpolated between cell centers.
      out = new Uint8ClampedArray(lum.length);
      let black = 0.45, white = 0.78;
      for (let y = 0; y < height; y++) {
        let fy = Math.min(Math.max((y + 0.5) / cell - 0.5, 0), rows - 1);
        let r0 = Math.floor(fy), r1 = Math.min(r0 + 1, rows - 1), ty = fy - r0;
        for (let x = 0; x < width; x++) {
          let fx = Math.min(Math.max((x + 0.5) / cell - 0.5, 0), cols - 1);
          let c0 = Math.floor(fx), c1 = Math.min(c0 + 1, cols - 1), tx = fx - c0;
          let top = raised[r0 * cols + c0] * (1 - tx) + raised[r0 * cols + c1] * tx;
          let bottom = raised[r1 * cols + c0] * (1 - tx) + raised[r1 * cols + c1] * tx;
          let ratio = lum[y * width + x] / (top * (1 - ty) + bottom * ty);
          out[y * width + x] = 255 * (ratio - black) / (white - black); // Uint8ClampedArray clamps to 0..255.
        }
      }
    }
    for (let i = 0, j = 0; j < out.length; i += 4, j++) data[i] = data[i + 1] = data[i + 2] = out[j];
    context.putImageData(image, 0, 0);
  }

  remembered() {
    // The camera chosen last time, as {id, label}, or null.
    try { return JSON.parse(localStorage.getItem("podium-camera")); }
    catch (err) { return null; }
  }

  async cameras() {
    // The device's cameras. Their names (labels) are blank until the user has
    // allowed this site to use the camera.
    let devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind == "videoinput");
  }

  async start(deviceId = null) {
    // Turn the camera on and show its picture. @deviceId names the camera to use;
    // without it, the camera chosen last time is found among the device's cameras
    // (see the class comment), or else the back camera is asked for.
    let turn = ++this.turn;
    let saved = this.remembered();
    if (!deviceId && saved) {
      let cameras = await this.cameras();
      let camera = cameras.find((camera) => camera.deviceId && camera.deviceId == saved.id) ??
                   cameras.find((camera) => camera.label && camera.label == saved.label);
      deviceId = camera?.deviceId;
    }
    // Ask for a big picture: a still is only as sharp as the camera's video, and
    // snap() scales it down afterwards. Everything is "ideal" rather than "exact",
    // so a camera that can't do it gives what it can, rather than failing.
    let video = { width: { ideal: 4096 }, height: { ideal: 3072 } };
    if (deviceId) video.deviceId = { ideal: deviceId };
    else video.facingMode = { ideal: "environment" };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    } catch (error) {
      if (turn == this.turn) this.fail(error);
      return;
    }
    if (turn != this.turn) { // The tab was left while the camera was coming on.
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    this.message.classList.add("void");
    this.video.srcObject = stream;
    this.video.play().catch(() => {}); // autoplay starts it too; this is for browsers that wait to be asked.

    // Now that the user has allowed the camera, the cameras' names are known.
    let cameras = await this.cameras();
    if (turn != this.turn) return;
    let current = stream.getVideoTracks()[0]?.getSettings().deviceId;
    // A browser that gave no ids before permission (Safari) can't have been asked for
    // the camera remembered by name. If that camera is here, but isn't the one that
    // came on, switch to it. This happens at most once a session: its id is saved below.
    if (!deviceId && saved?.label) {
      let camera = cameras.find((camera) => camera.label == saved.label);
      if (camera && camera.deviceId != current) {
        this.deselect();
        return this.start(camera.deviceId);
      }
    }
    let camera = cameras.find((camera) => camera.deviceId == current);
    if (camera) localStorage.setItem("podium-camera", JSON.stringify({ id: camera.deviceId, label: camera.label }));
    this.buildPicker(cameras, current);
  }

  buildPicker(cameras, current) {
    // When the device has more than one camera, show a drop-down of their names over
    // the top of the picture. As in the Review tool's settings, two cameras of the
    // same model are told apart by a number after the name.
    this.picker.classList.add("void");
    if (cameras.length < 2) return;
    let names = {}; // a camera's name in the drop-down -> its device
    cameras.forEach((camera, i) => {
      let label = camera.label || `Camera ${i + 1}`, name = label, n = 1;
      while (names[name]) name = `${label} (${++n})`;
      names[name] = camera;
    });
    let currentName = Object.keys(names).find((name) => names[name].deviceId == current);
    let select = new Select(Object.keys(names), currentName, this.panel, () => false); // The names come from the hardware.
    select.focusOnBuild = false; // Focused, the drop-down would sit in front of the picture, looking pressed.
    this.picker.replaceChildren(select.elm);
    this.picker.classList.remove("void");
    listen(select.toggle, "SELECTED", (e) => {
      let camera = names[e.detail];
      if (!camera || camera.deviceId == current) return; // Also fired for the initial choice.
      this.deselect();
      this.start(camera.deviceId);
    });
  }

  snap() {
    // Take a still of the camera's picture, scaled down to CameraView.maxSide, and
    // flash the picture white to say it was taken. In Copy, the still goes to the
    // paste buffer and the panel closes when the flash has faded; in Merge, it's
    // added to the strip. The still is taken from the video, the same picture the
    // user sees, so it isn't mirrored even if the camera faces the user.
    if (!this.stream || !this.video.videoWidth) return;
    // The part of the picture to keep, in the video's own pixels (see keptRect).
    let { x, y, width, height } = this.keptRect();
    let scale = Math.min(1, CameraView.maxSide / Math.max(width, height));
    let canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.getContext("2d").drawImage(this.video, x, y, width, height, 0, 0, canvas.width, canvas.height);
    CameraView.develop(canvas, this.settings.mode);
    // Without animation, animMs gives 0: there's no flash, and Copy's panel closes at once.
    let ms = animMs(300);
    this.flash.style.transition = "none";
    this.flash.style.opacity = "1";
    this.flash.offsetWidth; // Make the browser apply the opacity before the transition starts.
    this.flash.style.transition = `opacity ${ms}ms ease-out`;
    this.flash.style.opacity = "0";
    if (this.multi) {
      canvas.toBlob((blob) => {
        if (blob) this.addShot({ blob, url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height });
      }, "image/jpeg", 0.85);
      return;
    }
    _menu_.setPasteObj(canvas.toDataURL("image/jpeg", 0.85), "image/jpeg");
    toast("Photo copied");
    delayMs(ms, () => this.panel.hide());
  }

  get shotList() {
    // The Merge cell's shots, in page order, each {blob, url, width, height}: the
    // still as a JPEG blob, an object url of it that the strip's thumbnail shows, and
    // its size in pixels. Kept on the cell, not here, so they outlive this panel.
    let cell = _menu_.rings.page.cells.merge;
    return (cell.shots ??= []);
  }

  addShot(shot) {
    // Add @shot to the end of the strip, and scroll the strip to show it.
    this.shotList.push(shot);
    this.paintShots();
    this.shots.scrollLeft = this.shots.scrollWidth;
  }

  removeShot(index) {
    // Remove the shot at @index in the strip, and free its object url.
    let [shot] = this.shotList.splice(index, 1);
    if (shot) URL.revokeObjectURL(shot.url);
    this.paintShots();
  }

  paintShots() {
    // Show the shots in the strip. With none, the strip says how to take one, and
    // the Merge button is hidden, as there's nothing to merge.
    let shots = this.shotList;
    this.shots.replaceChildren(...shots.map((shot) => helm(`<div class="Camera__shot"><img src="${shot.url}"></div>`)));
    this.shots.classList.toggle("Camera__shots-empty", !shots.length);
    if (!shots.length) this.shots.textContent = "Tap the shutter for each page";
    this.mergeButton.style.visibility = shots.length ? "visible" : "hidden";
  }

  async toPdf() {
    // Make the shots into a pdf of one page per shot, in the strip's order, and hand
    // it to the Merge cell, as opening a pdf file does (see activateMerge). Each page
    // has its shot's shape, as large as fits in the score's frame (see class Pg in
    // score.js), so a photo page never makes the frame bigger. The shots are then
    // done with, and the panel closes so the user can tap the page to merge at.
    let shots = this.shotList;
    // A second tap on Merge while the pdf is being made would make it twice.
    if (!shots.length || this.merging) return;
    this.merging = true;
    try { await this.mergeShots(shots); }
    finally { this.merging = false; }
  }

  async mergeShots(shots) {
    // The work of toPdf, for @shots (see there).
    let { PDFDocument } = PDFLib;
    let doc = await PDFDocument.create();
    // Letter size, if there's no score to fit to.
    let frameWidth = _score_?.maxWidth || 612, frameHeight = _score_?.maxHeight || 792;
    for (let shot of shots) {
      let image = await doc.embedJpg(await shot.blob.arrayBuffer());
      let scale = Math.min(frameWidth / shot.width, frameHeight / shot.height);
      let width = shot.width * scale, height = shot.height * scale;
      doc.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
    }
    let pdfData = await doc.save();
    let pdf = await checkMergePdf(pdfData);
    if (!pdf) return;
    let name = shots.length == 1 ? "1 photo" : `${shots.length} photos`;
    shots.forEach((shot) => URL.revokeObjectURL(shot.url));
    shots.length = 0;
    this.paintShots();
    activateMerge(pdf, name);
    this.panel.hide();
  }

  fail(error) {
    // Say in the tab why the camera couldn't be used. The causes are those the
    // Review tool reports (see Review.buildOptions in tool.js), for the camera alone.
    let detail =
      error.name == "NotAllowedError" ? "Permission to use the camera was denied or dismissed." :
      error.name == "NotReadableError" ? "The camera is in use by another app, or the system's video stack was reset. Reloading Podium usually fixes this." :
      error.name == "NotFoundError" ? "No camera was found on this device." :
      `${escapeHtml(error.name)}: ${escapeHtml(error.message)}`;
    this.message.innerHTML = `<p><b>Can't use the camera.</b></p><p>${detail}</p>
      <p><a href="http://www.google.com/search?q=How+to+set+browser+permissions" target="_blank">How to set browser permissions</a></p>`;
    this.message.classList.remove("void");
  }
}

/**
class FileListView
  A widget container that displays a scrolling list of subwidgets, where
  each subwidget corresponds to a single file in a filesystem.
  Each subwidget displays file metadata, plus buttons to manipulate
  that entry. It is used to display the "recently used" File panel's
  tab face, as well as the faces of the TabViews encapsulated by
  FileSystemView.
**/
class FileListView {
  static css = css(
    "FileListView",
    `
    .Flv {
      position: absolute;
      height:100%;
      width:100%;
      color: var(--color-text);

       -webkit-mask-image: linear-gradient(to right, transparent, black .8em, black calc(100% - .8em), transparent);
       mask-image: linear-gradient(to right, transparent, black .8em, black calc(100% - .8em), transparent);


    }
    .Flv:focus {
      outline: none;
      background-color: #fff;
    }
    .Flv-list {
      position:relative;
      top:0px;
      display:flex;
      flex-flow:column;
    }
    .Flv-list__frame {
      position:relative;
      overflow:hidden;
      height: calc(100% - 6.5em);
      -webkit-mask-image: linear-gradient(to bottom, transparent, black .8em, black calc(100% - .8em), transparent);
      mask-image: linear-gradient(to bottom, transparent, black .8em, black calc(100% - .8em), transparent);            
    }
    .Fsv-list__frame {
      height: calc(100% - 10em);
    }
    .Flv-list__frame--save-mode {
      height: calc(100% - 16em); /* frame in save mode: allows room for FlvSave */
    }
    /* A file's or folder's own color is the same in every theme, so is its text's. */
    .Flv-list__item-selected {
      background: #b0b0b0 !important;
    }
    .Flv-list__file {
      width: calc(100% - 2em);
      font-size:1em;
      margin:.5em;
      padding:.5em;
      border-radius: var(--border-radius);
    }
    .Flv-list__file-header {
      display:flex;
      align-items:center;
      column-gap:.5em;
      color: #333;
      text-shadow: 1px 1px 1px #fff8;
    }
    .Flv-list__file-details {
      display:flex;
      justify-content: space-between;
      align-items:center;
      color: #333;
      text-shadow: 1px 1px 1px #fff8;
    }
     .Flv-list__file-properties {
       font-size:.75em;
       margin:.5em;
    }
    .Flv-path__sash {
      display: flex;
      position:relative;
      width: max-content;
      min-width: 100%;
      height: 3em;
      background-image: var(--pan-texture);
      margin-top: .5em;
    }
    .Flv-path {
      position:relative;
      width: max-content;
      left:0px;
      display:flex;
      align-items:center;
      column-gap:.5em;
      font-size:1em;
      margin-left:1em;
    }
    .Flv-path__dir {
      display:flex;
      align-items:center;
      padding:.5em;
      margin: 0 0.25em;
      border-radius: var(--border-radius);
      color: #333;
      text-shadow: 1px 1px 1px #fff8;
    }
    /* file name input element */
    .Flv-save__file
    { height: 2em;
      position: relative;
      /* flex: fill the row, less its margins and the Upload button. */
      flex: 1;
      min-width: 0;
      box-sizing: border-box;
      font-size:1.5em;
      border:none;
      border-radius:var(--border-radius);
      text-align: center;
      text-overflow: ellipsis;
      padding: 0em 1em;
      margin:.67em .5em .67em 1.33em;
      outline:none;
    }
   }
  `
  );

  iconsByExtension = { ".pdf": "Pdf", ".png": "Png", ".jpg": "Jpg" };

  // list listener operation members:
  listOp = {
    deltaY: 0,
    didMove: false,
    elm: null, // i.e. currentTarget
    flingTimeout: null,
    lowerBounds: 0,
    moveListener: null,
    offsetY: null,
    schedule: new Schedule(),
    target: null,
    upListener: null,
  };

  elm = helm(`
    <div class="Flv">
      <div data-tag="flvList__frame" class="Flv-list__frame">
        <div data-tag="flvList" class="Flv-list"></div>
      </div>
    </div>`);

  keyBuf = "" ;

  constructor(panel) {
    this.panel = panel;
    this.mode = panel.mode;
    Object.assign(this, dataIndex("tag", this.elm));
    panel.listeners.push(listen(this.elm, "pointerdown", this.onListDown.bind(this)));

    delay(1, () => { // delayed so subclass constructor, if any, can run...it might replace this.elm
      this.elm.tabIndex = 0 ; // required for list to be focused for keydown events
      this.elm.focus({preventScroll:true}) ;
      let l1 = listen(this.elm, "keydown", this.onKeyDown.bind(this)) ;
      let l2 = listen(this.elm, "wheel", (e) => {
        this.flvList.style.top = 
             clamp(this.flvList.offsetTop + e.deltaY, this.flvList__frame.offsetHeight - this.flvList.offsetHeight, 0) + "px";}) ;
      panel.listeners.push(l1, l2) ;
    });
  }

  // regex to parse off extension via extensionRegex.exec(fileName)[1]
  extensionRegex = /(?:\.([^.]+))?$/;

  // object that maps file extensions to mime types
  mimeTypes = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

  // This method determines if a given filename should be shown to the user
  // based on its extension.  The set of allowable extensions is determined
  // by this.mode: when this is "copy", image files ending in .jpeg,.jpg,.png
  // are accepted. Otherwise only files ending in .pdf are accepted. When
  // accepted, the extension (not including leading .) is returned, otherwise
  // null or undefined is returned.
  acceptExt(name) {
    let ext = this.extensionRegex.exec(name)[1];
    if (ext) {
      ext = ext.toLowerCase();
      let exts = this.mode == "copy" ? { jpeg: 1, jpg: 1, png: 1 } : { pdf: 1 };
      if (exts[ext]) return ext;
    }
    return null;
  }

  async checkExt(name, ext = ".pdf") {
    // ext should include the leading dot "."
    checkPath(name);
    if (name.toLowerCase().endsWith(ext)) return name;
    return new Promise((accept, reject) => {
      dialog(`Add extension <i>.pdf</i> to <i translate="no">${escapeHtml(name)}</i> ?`, { Yes: { svg: "Pdf" }, No: { svg: "Not Pdf" }, Cancel: { svg: "Cancel" } }, async (e, prop, tag, args) => {
        args.close();
        if (tag == "Yes") accept(name + ext);
        else if (tag == "No") accept(name);
        else accept(null);
      });
    });
  }

  select() {
    clearChildren(this.flvList);
    JSON.parse(localStorage.getItem("recent") || "[]").forEach(async (obj, index) => {
      if (this.acceptExt(obj.name)) this.flvList.append(await this.makeFileElm(obj));
    });
  }

  refresh() {}

  enterDialog(tag, dialog) {
    // Takes a dialog assumed to contain a pod-input element with a data-tag set to "input".
    // Listens for an keypup on "Enter" and, if found, calls fire() on the buttonsElm associated
    // with the given tag. 
    let input = dataIndex("tag", dialog).input;
    listen(input, "keyup", (e) => {
      if (e.key == "Enter") dialog.buttonsElm.self.fire(tag);
    });
  }; 

  async makeFileElm(properties) {
    let name = properties.name;
    let path = properties.path;
    checkPath(name, path);
    let isDir = properties.isDir ?? false;
    let source = properties.source || FileSrc.get(this.src) || "?";
    let size = properties.size || null;
    // sizes and dates as the Details panel shows them ("3.4 MB", "Sep 1, 2026, 6:00 AM")
    let when = (t) => {
      let date = t ? new Date(t) : null;
      return date && !isNaN(date) ? panels.DetailsPanel.dateFormat.format(date) : null;
    };
    let created = when(properties.created);
    let modified = when(properties.modified);
    let iconName = isDir ? "Folder" : (this.iconsByExtension[name.slice(name.lastIndexOf(".")).toLowerCase()] || "File");
    let color = this.colorFromText(name);
    let elm = helm(`
       <div ${isDir ? "data-dir='true'":""} data-name="${escapeHtml(name)}" data-path="${escapeHtml(path)}" data-source="${escapeHtml(source)}" class="Flv-list__file">
         <div class="Flv-list__file-header" translate="no">
           ${iconSvg(iconName, {style: "width:3.5em;height:2.5em" })}
           ${escapeHtml(name)}
         </div>
         <div class="Flv-list__file-details">
           <div class="Flv-list__file-properties">
             Source: ${noTranslate(escapeHtml(source))}<br>
             ${source == "Local" ? "" : "Path: " + noTranslate(escapeHtml(path) || "/") + "<br>"}
             ${size ? "Size: "+ noTranslate(panels.DetailsPanel.fileSize(size)) + "<br>" : ""}
             ${created ? "Created: "+ noTranslate(created) + "<br>" : ""}
             ${modified ? "Modified: "+ noTranslate(modified) + "<br>" : ""}
           </div>
           <div>
             ${source == "Local" ? "" : this.mode == "copy" ? "" : iconSvg("Pencil", {tag: "rename", size: "2.75em", style: "padding:.5em;"})}
             ${source == "Local" ? "" : this.mode == "copy" ? "" : iconSvg("Recycle", {tag: "trash", size: "3em", style: "padding:.5em;"})} </div>
           </div>
       </div>`);
    elm.style.background = color;
    return elm;
  }

  colorFromText(text) {
    // Return a css background from given text using
    // a hash, with no alpha so the color looks identical in both light and dark modes.
    // Mix with white to create pastel colors.
    // The hash is scrambled first, so that similar names ("x2", "x5"), whose hashes differ
    // only in their low bits, still get clearly different colors. Then its low 3 bytes are r, g, b.
    let h = strToHash(text);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    h ^= h >>> 16;
    let r = h & 255;
    let g = (h >>> 8) & 255;
    let b = (h >>> 16) & 255;

    // Mix 33% color with 67% white to create very light pastel
    r = Math.round(r / 3 + 170);
    g = Math.round(g / 3 + 170);
    b = Math.round(b / 3 + 170);
    return "#" + r.toString(16).padStart(2, '0') + g.toString(16).padStart(2, '0') + b.toString(16).padStart(2, '0');
  }


  // keyState stores state ulsed by the progressive match algorithms implemented by onKeyDown and markSelected.
  keyState = { keys: "",
    fileElm: null, // currently target fileElm, if any
    span: null, // current title <span> node
    txt: null // previous title text node, if any
  } ;
  
  markSelected(fileElm) {
    // Helper for the progressive match algorithm implemented in onKeyDown below. It 
    // marks the "key state" of the given fileElm by replacing the title (file or directory name), which
    // is a simple text node, by a <span>marked-title</span>. The title itself will have any characters that
    // match keyState.keys enclosed in <mark>...</mark> tags so user knows how much of the title's
    // name has matched. 
    if(this.keyState.span) // then restore previous target's txt
      this.keyState.span.replaceWith(this.keyState.txt) ; // replace span node with original text node
    if(!fileElm) {
      this.keyState.keys = "" ;
      this.keyState.fileElm = this.keyState.span = this.keyState.txt = null ; 
      return ;
    }
    this.keyState.fileElm = fileElm ;
    let txt = fileElm.querySelector(".Flv-list__file-header")?.querySelector("svg")?.nextSibling ;
    if(txt) {
      this.keyState.txt = txt;
      let tc = txt.textContent ;
      let re = new RegExp(this.keyState.keys.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), "i");
      // The filename is attacker-influenced (cloud/downloaded files), so each
      // segment must be HTML-escaped before going into innerHTML; only the
      // <mark> wrapper around the matched run is literal markup.
      let m = tc.match(re) ;
      let marked = m
        ? escapeHtml(tc.slice(0, m.index)) + `<mark>${escapeHtml(m[0])}</mark>` + escapeHtml(tc.slice(m.index + m[0].length))
        : escapeHtml(tc) ;
      this.keyState.span = helm(`<span>${marked}</span>`) ;
      txt.replaceWith(this.keyState.span) ;
    }
  }

  onKeyDown(e) {
    let frame = this.flvList.parentElement ;
    let sash = this.flvList ;
    let sashTop = null ;
    switch(e.key) {
      case "Home": sashTop = "0" ; break ;
      case "End": sashTop = frame.offsetHeight - sash.offsetHeight ; break;
      case "ArrowDown": // down 1 entry
        sashTop = sash.children[0].offsetHeight + sash.offsetTop ; break ;
      case "ArrowUp":  // up 1 entry
        sashTop = -sash.children[0].offsetHeight + sash.offsetTop ; break ;
      case "ArrowLeft": // up directory (FileSystemView only)
        if(this.constructor.name != "FileSystemView") return ;
        let pathLen = this.fsvPath.children.length ;
        if(pathLen > 2) { // path will always start with root and end with "New": we ignore them
          let target = this.fsvPath.children[pathLen - 3] ;
          this.setPath(target.dataset.path);
        }
        return ; 
      case "Enter": // open selection
        if(this.keyState.fileElm) {
          let { source, name, path, dir } = this.keyState.fileElm.dataset;
          if (dir && path !=null && name) this.getDir(path, name); // need !=null because path can be ""
          else if(source && path !=null && name) this.getFile(source, path, name) ;
          this.markSelected(null) ; // clear selection
        }
        return ;
      case "Backspace":
      case "Delete": 
        this.keyState.keys = this.keyState.keys.slice(0,-1) ;
      default: 
        let isNormal = /^[a-zA-Z0-9 .]$/.test(e.key) ; // normal key, i.e. not a navigational key
        if(isNormal) this.keyState.keys += e.key;
        let names = {}; // maps each file/directory name to containing fileElm
        Array.from(sash.children).forEach((child) => names[child.dataset.name] = child) ;
        let match = Object.keys(names).find((str) => { return new RegExp(this.keyState.keys.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), "i").test(str);}) ;
        if(match) {
          let fileElm = names[match] ;
          sashTop =  frame.offsetHeight / 2 - fileElm.offsetTop - fileElm.offsetHeight / 2 ;
          this.markSelected(this.keyState.keys.length > 0 ? fileElm:null) ;
        }
        else {
          if(isNormal) this.keyState.keys = this.keyState.keys.slice(0,-1) ; // no match...remove last key
        }
    }
    if(sashTop != null) sash.style.top = clamp(sashTop, frame.offsetHeight - sash.offsetHeight, 0) + "px" ;
  }

  onListDown(e) {
    e.taken = true; 
    this.elm.focus({ preventScroll: true}) ; // need preventScroll!
    let elm = this.flvList;
    elm.style.transition = "unset";
    let origin = elm.offsetTop;
    let minTop = this.flvList__frame.offsetHeight - elm.offsetHeight;
    if (this.panel.mode == "save") minTop -= this.fsvSave.offsetHeight;
    elm.setPointerCapture(e.pointerId);
    let drag = new Drag(e);

    let mv = listen(elm, "pointermove", (emv) => {
      drag.mv(emv) ;      
      if (drag.moved) elm.style.top = clamp(origin + emv.clientY - e.clientY, minTop, 0) + "px";
    });

    listen(
      elm,
      "pointerup",
      async (eup) => {
        drag.up(eup);
        unlisten(mv);
        if (drag.moved) {
          elm.style.transition = `${animMs(1000)}ms top ease-out`;
          return (elm.style.top = clamp(elm.offsetTop + drag.vY * 1000, minTop, 0) + "px");
        }
        let fileElm = e.target.closest(".Flv-list__file");
        if (!fileElm) return;
        fileElm.classList.add("Flv-list__item-selected");
        let { source, name, path, dir } = fileElm.dataset;
        let tag = e.target.dataset.tag;
        if (tag == "trash") dir ? this.trashDir(path, name) : this.trashFile(source, path, name);
        else if (tag == "rename") dir ? await this.renameDir(path, name) : await this.renameFile(source, path, name);
        else if (dir) await this.getDir(path, name);
        else if (this.panel.mode == "save") this.fsvSave__file.value = name;
        else await this.getFile(source, path, name);
        fileElm.classList.remove("Flv-list__item-selected");
      },
      { once: true }
    );
  }

  async getFile(source, requestedPath, requestedName) {
    if(this.mode != "copy" && this.mode != "merge" && !await checkUnsaved())
      return;
    _shade_.show("Downloading file");
    return new Promise(async (accept, reject) => {
      try {
        let src = FileSrc.get(source);
        let { path, name, data, size, created, modified, fileHandle } = await src.getFile(requestedPath, requestedName, this.panel.mode);
        let visitUpdate = { path, size, created, modified };
        if (this.panel.mode == "copy") {
          let ext = this.acceptExt(requestedName);
          if (ext) {
            _menu_.setPasteObj(await bytesToBase64DataUrl(data, this.mimeTypes[ext]), this.mimeTypes[ext]);
            Score.visit({ source, name, path }, visitUpdate);
            toast("File downloaded");
          }
        } else if (this.panel.mode == "merge") {
          let checked = await checkMergePdf(data);
          if (checked) {
            Score.visit({ source, name, path }, visitUpdate);
            activateMerge(checked, name);
          }
        } else {
          let score = await new Score().init(source, path, name, data);
          if (fileHandle) score.fileHandle = fileHandle;
          Score.visit(score, visitUpdate);
          toast("File downloaded");
        }
      } catch (error) {
        if (!error.handled) errDialog(error, "Error: failed to download file from cloud server.");
      } finally {
        _shade_.hide();
        this.panel.hide();
        accept();
      }
    });
  }

  async renameFile(source, path, name) {
    checkPath(path, name);
    _shade_.show("Renaming file");
    return new Promise((accept, reject) => {
      let dialogElm = dialog(
        `Confirm. Rename File:<br><br>
            <i translate="no">${escapeHtml(name)}</i><br>
              <br>To:<br>
        <input is="pod-input" type=text class="dialog__textInput" data-tag="input" value="${escapeHtml(name)}"></input>
       <hr>`,
        { Rename: { svg: "Pencil" }, Cancel: { svg: "Cancel" } },
        async (e, prop, tag, args) => {
          try {
            if (tag == "Cancel") return args.close();
            let input = dataIndex("tag", args.elm).input;
            let newName = input.value;
            if (newName.length == 0) return dialog("Error: 0-length filename.");
            newName = await this.checkExt(newName);
            if (!newName) return;
            if (newName == name) return dialog("Name unchanged.");
            args.close();
            let src = FileSrc.get(source);
            await src.renameFile(path, name, newName);
            // If we're renaming from a FileSystemView, call setPath.  But if we're renaming from
            // the Recent tab, "this" is a fileListView, and there is no setPath function...in this
            // case, invalidate any entry for the path in  src's cache.
            if (this.setPath) {
              await this.setPath(path, true);
              let cached = src.cache[path];
              Score.visit({ source, path, name, size: cached.size, created: cached.created, modified: cached.modified }, { name: newName });
            } else if (src.cache && src.cache[path]) {
              let cached = src.cache[path];
              Score.visit({ source, path, name, size: cached.size, created: cached.created, modified: cached.modified }, { name: newName });
              src.cache[path.ts] = 0; // invalidate path, forcing refresh on next fetch
              this.select();
            }
            toast("File renamed");
          } catch (error) {
            errDialog(error, "Error: failed to rename file on cloud server.");
          } finally {
            _shade_.hide();
            accept();
          }
        }
      );
      let input = dataIndex("tag", dialogElm).input;
      listen(input, "keyup", (e) => {
        if (e.key == "Enter") dialogElm.buttonsElm.self.fire("Rename");
      });
    });
  }

  async trashFile(source, path, name) {
    _shade_.show("Trashing file");

    return new Promise((accept, reject) => {
      dialog(`Confirm. Trash File:<br><br><i translate="no">${escapeHtml(name)}</i><hr>`, { Trash: { svg: "Recycle" }, Cancel: { svg: "Close" } }, async (e, prop, tag, args) => {
        try {
          args.close();
          if (tag == "Cancel") return;
          let src = FileSrc.get(source);
          await src.trashFile(path, name);
          Score.visit({ source, path, name });
          if (this.setPath) await this.setPath(path, true);
          else this.select();
          toast("File trashed");
        } catch (error) {
          errDialog(error, "Error: failed to trash file on cloud server.");
        } finally {
          _shade_.hide();
          accept();
        }
      });
    });
  }
}

/**
class FileSystemView
  Subclass of FileListView that adds a widget and functionality
  for managing a hierarchial file system and, when functioning
  in "save mode", for editing the file's name.
**/

class FileSystemView extends FileListView {
  src = null;
  isSave = false;
  path = "";
  posForPath = {};
  // path listener operation members:
  pathOp = {
    elm: null, // i.e. currentTarget
    target: null,
    moveListener: null,
    upListener: null,
    offsetX: null,
    deltaX: 0,
    didMove: false,
    leftBounds: 0,
  };

  elm = helm(`
      <div data-tag="fsv" class="Flv">
         <![CDATA[currently selected file path, left-to-right]]>
         <div data-tag="fsvPath" class="Flv-path__sash"></div>
         <![CDATA[text input for save filename (plus button), void for save panel]]>
         <div data-tag="fsvSave" class="void" style="display:flex;width:100%;align-items:center">
           <input is="pod-input" type="text" data-tag="fsvSave__file" class="Flv-save__file"/>
           <div data-tag="uploadButton"></div>  
         </div>
         <![CDATA[list of files, top-to-bottom]]>
         <div data-tag="flvList__frame" class="Flv-list__frame Fsv-list__frame">
           <div data-tag="flvList" class="Flv-list"></div>
         </div>
  
      </div>`);
  constructor(source, src, panel) {
    super(panel);
    this.source = source;
    this.src = src;
    Object.assign(this, dataIndex("tag", this.elm));
    listen(this.flvList, "pointerdown", this.onListDown.bind(this));
    listen(this.fsvPath, "pointerdown", this.onPathDown.bind(this));
    listen(this.fsvSave__file, "change", async () => await this.putFile(this.fsvSave__file.value));
  }

  select(tabView, tab) {
    if (this.panel.mode == "save") {
      if (!_score_) return;
      this.fsvSave.classList.remove("void");
      this.flvList__frame.classList.add("Flv-list__frame--save-mode");
      this.fsvSave__file.value = _score_.name;
      let uploadButton = new ButtonGroup({}, { Upload: { svg: "Upload" } }, async () => await this.putFile(this.fsvSave__file.value));
      uploadButton.elm.style = "margin:0 1.33em 0 0;"; // It sits right of the file name, in the same row.
      this.uploadButton.replaceWith(uploadButton.elm);
    } else {
      this.fsvSave.classList.add("void");
      this.flvList__frame.classList.remove("Flv-list__frame--save-mode");
    }
    let storedPath = localStorage.getItem(this.source) || "";
    this.setPath(this.path ||
       (_score_?.source == this.source ?
         _score_?.path : null) || storedPath, true);
  }

  populateFsvPath() {
    let elm = this.fsvPath;
    clearChildren(elm);
    let dirs = this.path.split("/");
    let dirElm = null;
    let path = "";
    dirs.forEach((dir) => {
      let icon = "Folder";
      let background = this.colorFromText(dir);
      if (dir == "") {
        // The root directory is represented by a src icon and name:
        background = "#fff0";
        dir = icon = this.source;
      } else path = path + "/" + dir;

      dirElm = helm(
        `<div dir-source="${escapeHtml(this.source)}" data-path="${escapeHtml(path)}" style="background:${background}" class="Flv-path__dir" translate="no">
         ${iconSvg(icon, { size: "1.5em" })}&nbsp${escapeHtml(dir)}&nbsp/</div>`
      );
      elm.append(dirElm);
    });

    // We could restrict "add directory" botton to save mode via "if (this.panel.mode == "save")",
    // but currently leaving it available for all modes
    if (true)
      // Add an entry that serves as "add directory" button
      elm.append(
        helm(
          `<div data-tag="newDir" data-path="${escapeHtml(path)}" data-source="${escapeHtml(this.source)}" class="Flv-path__dir">
         ${iconSvg("New Folder", { style: "pointer-events:none;width:2em;padding-left:3em;" })}&nbspNew</div>`
        )
      );

    elm.style.left = Math.min(getBox(elm.parentElement).width - getBox(elm).width, 0) + "px";
  }

  onPathDown(e) {
    let drag = new Drag(e);
    let elm = this.fsvPath;
    let origin = elm.offsetLeft;
    let minLeft = this.fsv.offsetWidth - elm.offsetWidth;
    elm.setPointerCapture(e.pointerId);

    let mv = listen(elm, "pointermove", (emv) => {
      drag.mv(emv) ;
      if(drag.moved) elm.style.left = clamp(origin + emv.clientX - e.clientX, minLeft, 0) + "px";
    });

    listen(elm, "pointerup", async (eup) => {
      drag.up(eup) ;
      unlisten(mv);
      if (drag.jab) {
        if(e.target.dataset.tag == "newDir") return await this.putDir(this.path);
        let target = e.target.closest(".Flv-path__dir");
        if (target) {
          let refresh = target.dataset.path == this.path;
          await this.setPath(target.dataset.path, refresh);
          if (refresh) toast("Refreshed");
        }
      }
    },
    { once: true });
  }

  async getDir(path, name) {
    this.posForPath[this.path] = this.flvList.style.top;
    this.path = pathJoin(this.path, name);
    await this.setPath(this.path, false, true);
  }

  async putDir(path) {
    _shade_.show("Creating folder");
    return new Promise((accept, reject) => {
      this.enterDialog(
        "Create",
        dialog(
          `Confirm. Create New Folder:<br><br>
        <input is="pod-input" type=text class="dialog__textInput" data-tag="input" value="unnamed"></input><hr>`,
          { Create: { svg: "New Folder" }, Cancel: { svg: "Close" } },
          (e, prop, tag, args) => {
            args.close();
            if (tag == "Cancel") return _shade_.hide();

            delay(1, async () => {
              try {
                let name = dataIndex("tag", args.elm).input.value;
                if (name.length == 0) return dialog("Error: 0-length folder name."); // ?? other syntax checks?
                await this.src.putDir(path, name);
                await this.setPath(pathJoin(path, name), true);
                toast("Folder created");
              } catch (error) {
                errDialog(error, "Error: failed to create folder on cloud server.");
              } finally {
                _shade_.hide();
                accept();
              }
            });
          }
        )
      );
    });
  }

  async renameDir(path, name) {
    checkPath(path, name);
    _shade_.show("Renaming folder");
    return new Promise((accept, reject) => {
      let dialogElm = dialog(
        `Confirm. Rename Folder:<br><br>
            <i translate="no">${escapeHtml(name)}</i><br>
              <br>To:<br>
        <input is="pod-input" type=text class="dialog__textInput" data-tag="input" value="${escapeHtml(name)}"></input>
       <hr>`,
        { Rename: { svg: "Pencil" }, Cancel: { svg: "Cancel" } },
        async (e, prop, tag, args) => {
          try {
            if (tag == "Cancel") return args.close();
            let input = dataIndex("tag", args.elm).input;
            _shade_.show();
            let newName = input.value;
            if (newName.length == 0) return dialog("Error: 0-length folder name."); // ?? other syntax checks?
            if (newName == name) return dialog("Folder name unchanged.");
            args.close();

            await this.src.renameDir(path, name, newName);
            await this.setPath(path, true);
            Score.visit({ source: this.source }, null, this.path);
            this.setPath(path, true);
          } catch (error) {
            errDialog(error, "Error: failed to rename folder on cloud server.");
          } finally {
            _shade_.hide();
            return accept();
          }
        }
      );

      let input = dataIndex("tag", dialogElm).input;
      listen(input, "keyup", (e) => {
        if (e.key == "Enter") dialogElm.buttonsElm.self.fire("Rename");
      });
    });
  }

  async trashDir(path, name) {
    _shade_.show("Trashing folder");
    return new Promise((accept, reject) => {
      dialog(`Confirm. Trash Folder:<br><br><i translate="no">${escapeHtml(name)}</i><hr>`, { Trash: { svg: "Recycle" }, Cancel: { svg: "Close" } }, async (e, prop, tag, args) => {
        try {
          args.close();
          if (tag == "Cancel") return;
          _shade_.show("Trashing folder");
          await this.src.trashDir(path, name);
          await this.setPath(path, true);
          toast("Folder trashed");
        } catch (error) {
          errDialog(error, "Error: Failed to trash folder on cloud server.");
        } finally {
          _shade_.hide();
          accept();
        }
      });
    });
  }

  async putFile() {
    let name = this.fsvSave__file.value;
    name = await this.checkExt(name);
    if (!name) return;
    try {
      _shade_.show("Checking path");
      let listing = await this.src.getDir(this.path, true);
      if (listing.files[name])
        await new Promise((accept, reject) =>
          dialog(`Confirm. Replace <i translate="no">${escapeHtml(name)}</i> ?`,
            { Replace: { svg: "Replace" }, Cancel: { svg: "Cancel" } }, async (e, prop, tag, args) => {
              args.close();
              if (tag == "Cancel") reject(new Error("", { cause: "cancelled" }));
              accept();
          })
        );
      _shade_.show("Uploading file");
      let score = _score_;
      let data = await _score_.toPdf();
      await this.src.putFile(this.path, name, data);
      score.update({ source: this.source, name: name, path: this.path });
      Score.visit(score, { size: data.length, modified: Date.now() });
      score.setDirty(false);
      await this.setPath(this.path, true);

      toast("File uploaded");
    } catch (error) {
      if (error.originalData) {
        dialog(`${escapeHtml(error.message)}<br><br>Upload original PDF instead (without Podium modifications)?`,
          { Upload: { svg: "Upload" }, Cancel: { svg: "Cancel" } }, async (e, prop, tag, args) => {
            args.close();
            if (tag == "Upload") {
              try {
                _shade_.show("Uploading original file");
                let data = error.originalData;
                await this.src.putFile(this.path, name, data);
                let score = _score_;
                score.update({ source: this.source, name: name, path: this.path });
                Score.visit(score, { size: data.length, modified: Date.now() });
                score.setDirty(false);
                await this.setPath(this.path, true);
                toast("Original file uploaded");
              } catch (err) {
                errDialog(err, "Failed to upload original file to cloud server");
              } finally {
                _shade_.hide();
              }
            }
          }
        );
      } else {
        errDialog(error, "Error: failed to upload file to cloud server.<br>Details in Console.");
      }
    } finally {
      _shade_.hide();
      this.panel.hide();
    }
  }

  async setPath(path, force = false) {
    if (this.source == "Local") return; // no path for Local files.
    _shade_.show("Reading folder");
    return new Promise(async (accept, reject) => {
      try {
        this.path = path;
        let listing;
        try {
          listing = await this.src.getDir(path, force);
          localStorage.setItem(this.source, path); // remember last path opened
        }
        catch(error) {
          if(error.cause == "cancelled") throw error ;
          localStorage.setItem(this.source, ""); // reset if path doesn't exist
          listing = await this.src.getDir("", force);
        }        
        this.populateFsvPath();
        clearChildren(this.flvList);
        for (let properties of Object.values(listing.files)) {
          // create entry for filename iff its extension indicates
          // it is appropriate for the given "this.mode" for this panel
          if (this.acceptExt(properties.name)) {
            properties.path = path;
            this.flvList.append(await this.makeFileElm(properties));
          }
        }
        for (let properties of Object.values(listing.dirs)) {
          properties.path = path;
          this.flvList.append(await this.makeFileElm(properties));
        }
        if (path in this.posForPath) this.flvList.style.top = this.posForPath[path];
        else this.flvList.style.top = "0px";
      } catch (error) {
        errDialog(error, "Error: Failed to read folder from cloud server.<br>Details in Console.");
      } finally {
        _shade_.hide();
        return accept();
      }
    });
  }
}
window._FileSrc_ = FileSrc; window._CachedSrc_ = CachedSrc;
