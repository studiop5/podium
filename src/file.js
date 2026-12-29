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

export { ScannerView, checkUnsaved, escapeHtml, FileSrc, FileListView, FileSystemView, LocalFileView };
import { animMs, css, ButtonGroup, SliderGroup, clamp, clearChildren, dataIndex, delay, delayMs, Drag, dragScroll, getBox, helm, iconSvg, listen, dialog, noTranslate, Schedule, strToHash, toast, unlisten } from "./common.js";
import { Pg, Score } from "./score.js";
import { PageSize, panels, Select } from "./panel.js";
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
  // Arm the Merge cell to merge @pdfData, named @name, at the page the user taps next.
  // @pdfData is a pdf file opened for Merge, or the Scanner tab's photos made into a pdf
  // (see ScannerView.merge).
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
class ScannerView
  The Scanner tab of the Copy and Merge panels: the camera's live picture, with a
  shutter button below it. The panels offer the tab only if the device has a camera
  (see ScannerView.present and OpenPanel.offerScanner in panel.js).

  A tap on the shutter shows the still in the corner editor (see below), with three
  buttons: Retake throws the still away and goes back to the camera, Review shows
  the still as Use would make it, in place of the editor, until it's tapped again,
  so the corners can be adjusted further without retaking it, and Use accepts it. Using a still is final: it can't be opened in the editor again, and
  its original is let go (see "Each shot" below). In Copy, Use puts the still in
  the paste buffer, just as opening an image file in the Local tab does, and
  closes the panel.

  In Merge, Use adds the still, a "shot", to a strip below the picture, and goes
  back to the camera for the next, so a run of pages can be photographed one after
  another. A tap on a shot's x removes it; to have it back, it's photographed
  again. The strip's Merge button makes the shots into a pdf, a page for each
  photo (see photoPdf), and hands it to the Merge cell, just as opening a pdf file
  does (see merge), then closes the panel. From there it's merged as any pdf is:
  the user taps the page to merge at, and the Merge dialog (see layout.js) asks
  which photos, and whether to bookmark the first (Mark; there's no Ink, as photos
  have no annotations). So each photo is a real pdf page as soon as it's merged,
  and can be rotated and cropped as any other (see CropPad in panel.js), without
  saving and reopening the score first. Until the Merge button is tapped, the shots
  are kept on the Merge cell (cell.shots), so closing the panel by mistake doesn't
  lose them: the next Merge panel shows them again.

  Below the picture is a bar: the shutter in its middle, a Camera button at its left
  and a Settings button at its right, and in Merge the Merge button at the bar's
  right end. Nothing lies over the picture but the guide (see below). Camera and
  Settings are a radio pair choosing which face the tab shows, as the Review tool's
  Video and Options buttons do: the camera face (the camera's picture), or the
  settings face in its place. The camera keeps running while the settings show. The settings are shared by both panels and remembered in
  localStorage (see ScannerView.settings):
  - Mode: Clean, Grey or Color, Color at first (see develop). Clean makes a photo of a page look like a
    photocopy, the paper white and the ink black. The live picture shows the mode
    roughly, by a CSS filter; the still is worked on pixel by pixel.
  - Guide: Page, Grid or None, Page at first (see paintGuide). Grid lays thin lines over the whole
    picture, two across and two down at its thirds, to help hold the page square-on
    with its staves level; it's only on the screen, never in the still. Page shows a
    frame in the shape of the page size (below), with the same lines inside it, and a
    still keeps only what's inside the frame.
  - Page Size: as Page > Add offers (see PageSize in panel.js), "Match Score" at first:
    the score's frame (see class Pg in score.js). It's the shape of the Page guide's
    frame, and in Merge, each photo's page is as large as fits in it (see photoPgs),
    so with "Match Score" merging a photo doesn't change the score's frame.
  - Resolution: 150 to 300 dots per inch, 200 at first, of the page size: how many
    pixels a still may keep (see maxSide). More is sharper, especially printed, but
    each photo page adds more to the score's file.
  - Camera: which camera, when there's more than one (see buildPicker).

  Straightening. A page photographed at a slant comes out as a four-sided shape
  that isn't a rectangle, with its staves running downhill. The corner editor shows
  the still, frozen, with four corners joined by an outline, which the user drags
  onto the page's corners. It's a Fabric canvas, the still a fabric.Image whose
  only controls are its corners (see edit). While a corner is dragged, a large
  magnifier in the middle of the picture shows the picture around it (see
  paintLoupe). A page framed as the guide suggests has its corners out toward the
  edges, so the middle is where there's most room, and furthest from the finger.
  The page within the corners is then mapped onto a rectangle
  (see unwarp): the score's page shape with the Page guide, else the shape the
  corners' sides suggest. The corners start at the Page guide's frame, where the
  user lined the page up, or else at the picture's own corners.

  Each shot starts as its original: the camera's whole picture, in color, at full
  size ("raw"), with its corners and its mode (see capture). The editor shows the
  original, and Use makes the still from it (see render): straightened first, then
  worked over for the mode, as Clean finds the paper better on a straightened page
  with nothing around it. Once the still is made, the original is let go, so the
  strip holds only the finished stills.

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
class ScannerView {
  static css = css(
    "ScannerView",
    `
    /* A tab's face is as tall as the whole panel, header included, so the picture
       is made shorter by the room the panel's header and its row of tabs take, to
       end at the panel's bottom. The Recent tab's list does the same, by the same
       amount (see .Flv-list__frame). */
    .Scanner {
      position: relative;
      display: flex;
      flex-direction: column;
      width: 100%;
      height: calc(100% - 6.5em);
      background: #000;
      overflow: hidden;
      /* The background of the bars and the settings face: the panel's color, in some
         themes slightly see-through, laid over white, so it's opaque. Nothing behind
         them, neither the picture nor the score, shows through. */
      --camera-bar-bg: linear-gradient(var(--panel-bg), var(--panel-bg)), #fff;
    }
    /* The picture, with what's laid over it, takes what room the strip leaves. It
       clips, so the dimming around the Page guide (.Scanner__guide-page) stays on it. */
    .Scanner__view {
      position: relative;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    /* In Merge, the strip of shots, between the picture and the bar below it. The
       shots scroll sideways when there are more than fit. */
    .Scanner__strip {
      display: flex;
      align-items: center;
      height: 5em;
      padding: 0 .4em;
      background: var(--camera-bar-bg);
    }
    .Scanner__shots {
      display: flex;
      flex: 1;
      gap: .4em;
      height: 4.2em;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .Scanner__shots::-webkit-scrollbar {
      display: none;
    }
    .Scanner__shot {
      position: relative;
      flex: none;
      height: 100%;
    }
    .Scanner__shot img {
      height: 100%;
      border-radius: .2em;
      pointer-events: none;
    }
    /* The x on each shot: a tap on it removes the shot. */
    .Scanner__remove {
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
    .Scanner__video {
      position: absolute;
      inset: 0;
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    /* The bar below the picture, in both panels: the shutter in its middle, with the
       Video and Settings buttons either side of it, and in Merge the Merge button at
       the bar's right end. While the corner editor shows, it holds the editor's bar
       instead (see .Scanner__editBar).
       A line along its top divides it from the face above. The line is the bar's own,
       not the face's, so it stays where it is on either face: the settings face has
       the bar's color, and Merge's strip, which has it too, is hidden meanwhile. */
    .Scanner__bar {
      border-top: 1px solid #0002;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 5.4em;
      padding: 0 .4em;
      background: var(--camera-bar-bg);
    }
    /* The Camera and Settings buttons (see showSettings), one group centered in the bar
       as the shutter is, with a gap between them that the shutter sits in. The gap is
       the shutter's width and a little room either side. */
    .Scanner__views {
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      margin: 0;
      gap: 5.6em;
    }
    /* The Merge button is the only button left in the bar's own row, so it's pushed
       to the row's right end. */
    .Scanner__bar-end {
      margin-left: auto;
    }
    /* A round Podium button bearing a lens's aperture (the Shutter icon in icon.js),
       centered in the bar whatever is either side of it. It has the surface and
       shadow of the buttons beside it (see ButtonGroup in common.js), so it reads as
       something to press, but it's round, as a camera's shutter is, and larger, as
       it's the button pressed most. While pressed, it's pressed in, as a chosen
       button is. */
    .Scanner__shutter {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 4.4em;
      height: 4.4em;
      padding: .5em;
      box-sizing: border-box;
      transform: translate(-50%, -50%);
      border-radius: 50%;
      color: var(--color-text);
      background-image: var(--button-bg);
      box-shadow: var(--button-shadow);
    }
    .Scanner__shutter svg {
      display: block;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }
    .Scanner__shutter:active {
      background-image: var(--button-on-bg);
      box-shadow: var(--button-on-shadow);
    }
    /* While the settings face hides the picture, there's nothing to take, and the
       shutter is hidden: faded, it would look like something showing through. */
    .Scanner-settings .Scanner__shutter {
      visibility: hidden;
    }
    /* Until the camera's picture is showing, there's nothing to take. */
    .Scanner__shutter-off {
      opacity: .3;
      pointer-events: none;
    }
    .Scanner__flash {
      position: absolute;
      inset: 0;
      background: #fff;
      opacity: 0;
      pointer-events: none;
    }
    /* The settings face (see showSettings), laid over the picture while it's open, as
       the Review tool's options face is: the picture stays underneath, so the camera
       keeps playing. Merge's strip and the guide are hidden meanwhile, to give the
       face more room. It scrolls if the panel is too short for it, and an open
       drop-down's list reaches down only to its bottom (see Select's listBottom in
       panel.js).
       As the panels' other lists are, it's scrolled by a drag between its controls
       (see the constructor, and dragScroll in common.js), and the browser never pans
       it. Were the browser to pan it, a finger moved off a slider, up or down, to
       adjust it finely (see PodiumSlider in common.js) would pan the face, and the
       browser would cancel the slider's touch, losing the adjustment. */
    .Scanner__settings {
      position: absolute;
      inset: 0;
      display: none;
      padding: .4em 1em 1em;
      overflow-y: auto;
      background: var(--camera-bar-bg); /* Opaque: the picture behind would confuse the settings. */
    }
    .Scanner-settings .Scanner__settings {
      display: block;
    }
    .Scanner-settings .Scanner__strip,
    .Scanner-settings .Scanner__guide {
      display: none;
    }
    /* A long camera name is cut short, on one line, rather than wrapped. */
    .Scanner__picker .Select__toggle {
      display: block;
      line-height: 2.6em;
      text-align: center;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .Scanner__message {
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
    .Scanner__message a {
      color: #fff;
    }
    /* The live picture's rough likeness of the mode (see develop for the real thing). */
    .Scanner__video-grey {
      filter: grayscale(1);
    }
    .Scanner__video-clean {
      filter: grayscale(1) contrast(1.7) brightness(1.15);
    }
    /* The grid lies over the picture itself, not the black bars beside it. Its
       lines are white, edged with a dark shadow, so they show against white paper
       as well as a dark room. */
    .Scanner__guide {
      position: absolute;
      pointer-events: none;
    }
    .Scanner__guide > div {
      position: absolute;
      background: #fffc;
      box-shadow: 0 0 1px 1px #0005;
    }
    .Scanner__guide-across {
      left: 0;
      right: 0;
      height: 1px;
    }
    .Scanner__guide-down {
      top: 0;
      bottom: 0;
      width: 1px;
    }
    /* The corner editor (see edit). While it shows, the camera's picture and its
       guide are hidden, and so is Merge's strip, to give the editor room. The bar's
       own buttons give way to the editor's. */
    .Scanner-editing .Scanner__video,
    .Scanner-editing .Scanner__guide,
    .Scanner-editing .Scanner__strip,
    .Scanner-editing .Scanner__shutter,
    .Scanner-editing .Scanner__views,
    .Scanner-editing .Scanner__bar-end {
      display: none;
    }
    /* The corner editor's Fabric canvas (see edit) fills the view. Fabric wraps it in
       a div of its own (.canvas-container), sized to match. */
    .Scanner__editor {
      position: absolute;
      inset: 0;
      touch-action: none;
    }
    /* Review's view of the still (see edit), over the corner editor, fitted to the
       view and centered, as the picture is. */
    .Scanner__preview {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: contain;
      background: #000;
    }
    /* The editor's bar: Retake, Review and Use, in the middle of the bar. */
    .Scanner__editBar {
      flex: 1;
      display: flex;
      justify-content: center;
    }
    /* The Page guide's frame: a white outline, with the picture outside it dimmed,
       as that part isn't kept. */
    .Scanner__guide-page {
      box-sizing: border-box;
      border: .15em solid #fff;
      box-shadow: 0 0 0 100vmax #0005;
    }
    /* Inside the Page guide's frame, the thirds lines are fainter than the frame, so
       the frame, which is what the page is lined up with, stands out. */
    .Scanner__guide-page > div {
      background: #fff6;
      box-shadow: 0 0 1px #0003;
    }
  `
  );

  static maxSide() {
    // A still's longer side, in pixels, at most: the Resolution setting, in dots per
    // inch, over the page size's longer side (see pageSize), in inches. A camera's
    // full picture can be 4000px or more, which would add megabytes to the score for
    // each still; the user chooses how much sharpness is worth (see the class
    // comment). A still is never made larger than its corners enclose, though (see
    // render), so a higher resolution can't sharpen a camera's picture beyond what it
    // is, only keep more of it.
    return Math.round((ScannerView.settings.Resolution * Math.max(...ScannerView.pageSize())) / 72);
  }

  // A shot's original ("raw": see the class comment), longer side at most, in
  // pixels: as much of the camera's picture as is worth keeping to straighten from.
  static rawMax = 4096;

  static get settings() {
    // The settings (see the class comment), shared by the Copy and Merge panels'
    // Scanner tabs: { mode, guide, size, Width, Height, Resolution }. size, Width and
    // Height are the page size, as PageSize (panel.js) keeps it; Resolution is in
    // dots per inch (see maxSide). Read from localStorage the
    // first time they're asked for; saved by saveSettings.
    if (ScannerView.settingsKept) return ScannerView.settingsKept;
    let size = null;
    try { size = JSON.parse(localStorage.getItem("podium-camera-size")); } catch (err) {}
    let settings = {
      mode: localStorage.getItem("podium-camera-mode") || "Color",
      guide: localStorage.getItem("podium-camera-guide") || "Page",
      size: PageSize.options[size?.size] ? size.size : "Match Score",
      Width: size?.Width > 0 ? size.Width : 612,
      Height: size?.Height > 0 ? size.Height : 792,
      Resolution: clamp(Number(localStorage.getItem("podium-camera-dpi")) || 200, 150, 300),
    };
    if (!ScannerView.modes.includes(settings.mode)) settings.mode = "Color";
    if (!ScannerView.guides.includes(settings.guide)) settings.guide = "Page";
    return (ScannerView.settingsKept = settings);
  }

  // Counts the changes to the page size setting, so a Scanner tab can tell whether
  // the other panel's has changed it since it last showed it (see showSettings).
  static sizeChanges = 0;

  static saveSettings() {
    let { mode, guide, size, Width, Height } = ScannerView.settings;
    localStorage.setItem("podium-camera-mode", mode);
    localStorage.setItem("podium-camera-guide", guide);
    localStorage.setItem("podium-camera-size", JSON.stringify({ size, Width, Height }));
    localStorage.setItem("podium-camera-dpi", ScannerView.settings.Resolution);
  }

  static pageSize() {
    // The page size setting, as [width, height] in page points: the score's frame
    // (see class Pg in score.js) for "Match Score", or Letter's without a score.
    let { size, Width, Height } = ScannerView.settings;
    if (size == "Match Score") return [_score_?.maxWidth || 612, _score_?.maxHeight || 792];
    return [Width, Height];
  }

  static pageShape() {
    // The shape (width / height) of the page size setting (see pageSize).
    let [width, height] = ScannerView.pageSize();
    return width / height;
  }

  // The modes (see develop), and the guides (see paintGuide), in the order the
  // settings face offers them: the one most useful for photographing a page first.
  // The mode is Color until another is chosen, but the guide is Page, which keeps
  // just the page and starts the corner editor's corners at its frame.
  static modes = ["Clean", "Grey", "Color"];
  static guides = ["Page", "Grid", "None"];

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
      <div class="Scanner">
        <div class="Scanner__view">
          <video data-tag="video" class="Scanner__video" playsinline autoplay></video>
          <div data-tag="editor" class="Scanner__editor void"><canvas data-tag="editorElm"></canvas></div>
          <canvas data-tag="preview" class="Scanner__preview void"></canvas>
          <div data-tag="guide" class="Scanner__guide void">
            <div class="Scanner__guide-across" style="top:33.33%"></div>
            <div class="Scanner__guide-across" style="top:66.67%"></div>
            <div class="Scanner__guide-down" style="left:33.33%"></div>
            <div class="Scanner__guide-down" style="left:66.67%"></div>
          </div>
          <div data-tag="flash" class="Scanner__flash"></div>
          <div data-tag="message" class="Scanner__message void"></div>
          <div data-tag="settingsFace" class="Scanner__settings DragScroll">
            <!-- The drop-downs come first: an open drop-down's list reaches down only
                 to the face's bottom (see the CSS), so it has the most room there. -->
            <div data-tag="pickerRow" class="void">
              <div class="Panel__heading Panel__heading-first">Camera</div>
              <div data-tag="picker" class="Scanner__picker"></div>
            </div>
            <div data-tag="sizeHeading" class="Panel__heading Panel__heading-first">Page Size</div>
            <div data-tag="sizeSelect"></div>
            <div data-tag="sizeSliders"></div>
            <div class="Panel__heading">Resolution</div>
            <div data-tag="resolutionSlider"></div>
            <div class="Panel__heading">Mode</div>
            <div data-tag="modeButtons"></div>
            <div class="Panel__heading">Guide</div>
            <div data-tag="guideButtons"></div>
          </div>
        </div>
        <div data-tag="strip" class="Scanner__strip void">
          <div data-tag="shots" class="Scanner__shots"></div>
        </div>
        <div class="Scanner__bar">
          <div data-tag="viewButtons"></div>
          <div data-tag="shutter" class="Scanner__shutter Scanner__shutter-off" title="Take a photo">${iconSvg("Shutter")}</div>
          <div data-tag="mergeButton" class="Scanner__bar-end"></div>
          <div data-tag="editBar" class="Scanner__editBar void">
            <div data-tag="editButtons" class="Scanner__editButtons"></div>
          </div>
        </div>
      </div>`);
    Object.assign(this, dataIndex("tag", this.elm));
    // In the Merge panel, shots collect in the strip (see the class comment).
    this.multi = panel.mode == "merge";
    if (this.multi) {
      this.strip.classList.remove("void");
      let button = new ButtonGroup({}, { Merge: { svg: "Merge" } }, () => this.merge());
      button.elm.classList.add("Scanner__bar-end");
      this.mergeButton.replaceWith(button.elm);
      this.mergeButton = button.elm;
      this.paintShots();
      // Only a shot's x does anything: a used shot is final (see the class comment).
      panel.listeners.push(listen(this.shots, "pointerup", (e) => {
        let elm = e.target.closest(".Scanner__remove")?.closest(".Scanner__shot");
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
        if (this.stream) this.shutter.classList.remove("Scanner__shutter-off");
        this.paintGuide(); // Only now is the picture's size known.
      }),
      listen(this.shutter, "pointerup", () => this.snap()),
      // A press anywhere on the corner editor is the editor's, on a corner or not: a
      // corner is placed with small, slow moves, which the long-press timer
      // (Gestures.watch, main.js) would otherwise take for a press-and-hold, and
      // summon the menu. A near miss of a corner shouldn't summon it either.
      // The pointer is captured, too, so its release goes to the editor wherever it
      // happens: Fabric doesn't capture it, and a corner let go over the Retake or Use
      // button would otherwise tap the button.
      listen(this.editor, "pointerdown", (e) => {
        if (!this.editing) return;
        e.taken = true;
        e.target.setPointerCapture?.(e.pointerId);
      })
    );
    this.editing = null; // the shot in the corner editor, while it shows (see edit)
    // The settings face scrolls when the panel is too short for it, by a drag that
    // starts anywhere but on a control (see dragScroll in common.js). A press on a
    // button, a slider's track or knob, or a drop-down is left to it; a drag on a
    // slider's label line scrolls. (A drop-down's own element has no class: its
    // toggle and list are matched.)
    panel.listeners.push(dragScroll(this.settingsFace, {
      skip: (e) => !!e.target.closest("[data-button], .Slider, .Select__toggle, .Select__frame"),
    }));
    // The guide and the corner editor are laid out to the view's size, which changes
    // with the panel's, and when Merge's strip is hidden or shown again (see the CSS).
    // The observer watches the view while the camera is on (see start and deselect).
    this.resizeObserver = new ResizeObserver(() => { this.paintGuide(); this.fitEditor(); });

    // The Camera and Settings buttons, either side of the shutter: a radio pair
    // choosing the camera face or the settings face (see showSettings). Camera's icon
    // is the Scanner tab's still camera; Settings' is the Review tool's Options icon,
    // as its Options button does the same.
    this.views = new ButtonGroup({ view: "Camera" },
      { Camera: { svg: "Scanner", radio: "view" }, Settings: { svg: "Options", radio: "view" } },
      (_e, _prop, _tag, props) => this.showSettings(props.view == "Settings"));
    this.views.elm.classList.add("Scanner__views");
    this.viewButtons.replaceWith(this.views.elm);
    // The settings face's Mode and Guide: one button for each, the current one active.
    let settings = ScannerView.settings;
    this.modes = new ButtonGroup(settings, Object.fromEntries(ScannerView.modes.map((mode) =>
      [mode, { svg: mode + " Mode", radio: "mode" }])), () => {
      ScannerView.saveSettings();
      this.paintMode();
    });
    this.modeButtons.replaceWith(this.modes.elm);
    this.guides = new ButtonGroup(settings, Object.fromEntries(ScannerView.guides.map((guide) =>
      [guide, { svg: "Scanner " + guide, radio: "guide" }])), () => {
      ScannerView.saveSettings();
      this.paintGuide();
    });
    this.guideButtons.replaceWith(this.guides.elm);
    this.sizeShown = null; // the sizeChanges the size controls show (see showSettings)
    // The Resolution slider. Its label says what the resolution means for the page
    // size: the most pixels a still may have on its longer side (see maxSide).
    this.resolution = new SliderGroup(settings, {
      Resolution: { min: 150, max: 300, step: 50,
        msg: (_tag, val) => `${noTranslate(`${val} dpi`)}, at most ${noTranslate(`${ScannerView.maxSide()}px`)}` },
    }, () => ScannerView.saveSettings());
    this.resolutionSlider.replaceWith(this.resolution.elm);
    this.paintMode();
  }

  get settings() {
    // The shared settings (see ScannerView.settings).
    return ScannerView.settings;
  }

  buildSize() {
    // Put the page size's drop-down and sliders (see PageSize in panel.js) in the
    // settings face. The drop-down measures its own width when it's made, so it must
    // be made while the face shows (see showSettings).
    this.sizeShown = ScannerView.sizeChanges;
    let size = new PageSize(ScannerView.settings, this.panel, () => {
      ScannerView.saveSettings();
      this.sizeShown = ++ScannerView.sizeChanges; // This tab shows its own change already.
      this.resolution.refresh(); // Its label's pixels depend on the page size.
      this.paintGuide();
    });
    size.select.focusOnBuild = false; // Focusing it would scroll the panel to it.
    size.select.listBottom = this.settingsFace;
    this.sizeSelect.replaceWith(size.select.elm);
    this.sizeSelect = size.select.elm;
    this.sizeSliders.replaceWith(size.customGroup.elm);
    this.sizeSliders = size.customGroup.elm;
  }

  showSettings(on) {
    // Show the settings face in place of the picture, or the picture again. The
    // camera keeps running, but the shutter can't be used while the picture's hidden.
    this.elm.classList.toggle("Scanner-settings", on);
    if (on) {
      this.modes.refresh();
      this.guides.refresh();
      this.resolution.refresh();
      // The size controls are made the first time the face opens, and again if the
      // page size has changed since, in the other panel's Scanner tab.
      if (this.sizeShown != ScannerView.sizeChanges) this.buildSize();
    } else this.paintGuide(); // The guide can only be placed while the picture shows.
  }

  select() {
    // The tab was chosen, or the panel was shown again with this tab chosen.
    if (!this.stream) this.start();
    return false;
  }

  deselect() {
    // The tab was left, or the panel hidden: turn the camera off.
    this.resizeObserver.disconnect();
    this.turn++;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.shutter.classList.add("Scanner__shutter-off");
  }

  paintMode() {
    // Show the mode on the live picture, roughly (see the CSS above).
    let mode = this.settings.mode;
    this.video.classList.toggle("Scanner__video-grey", mode == "Grey");
    this.video.classList.toggle("Scanner__video-clean", mode == "Clean");
  }

  pageRect() {
    // The Page guide's frame, in the video's own pixels: the largest rectangle in the
    // shape of the page size setting (see pageShape) that fits in the picture with a
    // margin of 3% all round, centered. The margin leaves room to
    // see the page's edges inside the frame.
    let { videoWidth: vw, videoHeight: vh } = this.video;
    let shape = ScannerView.pageShape();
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
    // The video element's size is measured to the fraction of a pixel, as the guide is
    // placed: clientWidth and clientHeight are rounded to whole pixels.
    let { videoWidth: vw, videoHeight: vh } = this.video;
    let { width: ew, height: eh } = this.video.getBoundingClientRect();
    let guide = this.settings.guide;
    let show = guide != "None" && vw > 0 && ew > 0;
    this.guide.classList.toggle("void", !show);
    if (!show) return;
    this.guide.classList.toggle("Scanner__guide-page", guide == "Page");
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
    // green and blue). Clean makes a photo of a page look like a photocopy:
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
    if (mode != "Grey" && mode != "Clean") return;
    let { width, height } = canvas;
    let context = canvas.getContext("2d");
    let image = context.getImageData(0, 0, width, height), data = image.data;
    let lum = new Uint8ClampedArray(width * height);
    for (let i = 0, j = 0; j < lum.length; i += 4, j++)
      lum[j] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    let out = lum;
    if (mode == "Clean") {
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
    this.resizeObserver.observe(this.video); // A second observe is ignored.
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
    // When the device has more than one camera, show a drop-down of their names in the
    // settings face. As in the Review tool's settings, two cameras of the same model
    // are told apart by a number after the name.
    this.pickerRow.classList.add("void");
    this.sizeHeading.classList.add("Panel__heading-first");
    if (cameras.length < 2) return;
    let names = {}; // a camera's name in the drop-down -> its device
    cameras.forEach((camera, i) => {
      let label = camera.label || `Camera ${i + 1}`, name = label, n = 1;
      while (names[name]) name = `${label} (${++n})`;
      names[name] = camera;
    });
    let currentName = Object.keys(names).find((name) => names[name].deviceId == current);
    let select = new Select(Object.keys(names), currentName, this.panel, () => false); // The names come from the hardware.
    select.focusOnBuild = false; // Focusing it would scroll the settings face to it.
    select.listBottom = this.settingsFace; // The face scrolls: see the CSS.
    this.picker.replaceChildren(select.elm);
    this.pickerRow.classList.remove("void");
    this.sizeHeading.classList.remove("Panel__heading-first"); // The Camera heading tops the face now.
    listen(select.toggle, "SELECTED", (e) => {
      let camera = names[e.detail];
      if (!camera || camera.deviceId == current) return; // Also fired for the initial choice.
      this.deselect();
      this.start(camera.deviceId);
    });
  }

  async snap() {
    // Take a shot of the camera's picture (see capture), flash the picture white to
    // say it was taken, and show the shot in the corner editor. Its Use button makes
    // the still (see render): in Merge, the still goes to the strip, and the camera
    // shows again for the next; in Copy, it goes to the paste buffer.
    if (!this.stream || !this.video.videoWidth) return;
    // Without animation, animMs gives 0, and there's no flash.
    let ms = animMs(300);
    this.flash.style.transition = "none";
    this.flash.style.opacity = "1";
    this.flash.offsetWidth; // Make the browser apply the opacity before the transition starts.
    this.flash.style.transition = `opacity ${ms}ms ease-out`;
    this.flash.style.opacity = "0";
    let shot = await this.capture();
    this.edit(shot, async (canvas) => {
      if (this.multi) {
        // The strip and merging need only the still: a JPEG blob, its object url,
        // and its size in pixels. The shot, with its original, is let go.
        let blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
        this.endEdit();
        this.addShot({ blob, url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height });
        return;
      }
      _menu_.setPasteObj(canvas.toDataURL("image/jpeg", 0.85), "image/jpeg");
      toast("Photo copied");
      this.endEdit();
      this.panel.hide();
    });
  }

  async capture() {
    // Make a shot of the camera's picture: {raw, rawWidth, rawHeight, corners, page,
    // mode}. raw is the whole picture, in a canvas, at most ScannerView.rawMax on its
    // longer side. It's kept as pixels, not encoded, as it's only needed until the
    // shot is used or retaken (see edit). corners are where the page is in raw, in its pixels, from the top
    // left clockwise, or null for the whole picture: with the Page guide, they're its
    // frame's corners. page says whether the Page guide was on, which makes the shot
    // the score's page shape (see render). The mode is the mode button's. The still is
    // taken from the video, the same picture the user sees, so it isn't mirrored even
    // if the camera faces the user.
    let { videoWidth: vw, videoHeight: vh } = this.video;
    let scale = Math.min(1, ScannerView.rawMax / Math.max(vw, vh));
    let canvas = document.createElement("canvas");
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);
    canvas.getContext("2d").drawImage(this.video, 0, 0, canvas.width, canvas.height);
    let page = this.settings.guide == "Page", corners = null;
    if (page) {
      let { x, y, width, height } = this.pageRect();
      let [left, top, right, bottom] = [x * scale, y * scale, (x + width) * scale, (y + height) * scale];
      corners = [[left, top], [right, top], [right, bottom], [left, bottom]];
    }
    return { raw: canvas, rawWidth: canvas.width, rawHeight: canvas.height, corners, page, mode: this.settings.mode };
  }

  static async render(shot) {
    // Make @shot's still, in a new canvas, from its original: the part within its
    // corners, mapped onto a rectangle (see unwarp), then worked over for its mode
    // (see develop). The rectangle is the score's page shape if the shot was taken
    // with the Page guide, else the shape the corners' sides suggest (the average
    // lengths of the top and bottom, and of the sides). It has about as many pixels
    // as the corners enclose, with its longer side at most ScannerView.maxSide().
    let { rawWidth: rw, rawHeight: rh } = shot;
    let quad = shot.corners ?? [[0, 0], [rw, 0], [rw, rh], [0, rh]];
    let length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let across = (length(quad[0], quad[1]) + length(quad[3], quad[2])) / 2;
    let down = (length(quad[0], quad[3]) + length(quad[1], quad[2])) / 2;
    let shape = shot.page ? ScannerView.pageShape() : across / down;
    let longer = Math.min(ScannerView.maxSide(), Math.max(across, down));
    let canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(shape >= 1 ? longer : longer * shape));
    canvas.height = Math.max(1, Math.round(shape >= 1 ? longer / shape : longer));
    let source = shot.raw;
    // A rectangle that's square to the picture needs no mapping, only cutting out and
    // scaling, which the browser does faster and more smoothly.
    let square = quad[0][1] == quad[1][1] && quad[3][1] == quad[2][1] && quad[0][0] == quad[3][0] && quad[1][0] == quad[2][0];
    if (square) {
      let [[left, top], , [right, bottom]] = quad;
      canvas.getContext("2d").drawImage(source, left, top, right - left, bottom - top, 0, 0, canvas.width, canvas.height);
    } else ScannerView.unwarp(source, quad, canvas);
    ScannerView.develop(canvas, shot.mode);
    return canvas;
  }

  static unwarp(source, quad, canvas) {
    // Fill @canvas with the part of @source (an image) within the four corners @quad,
    // ([x, y] in @source's pixels, from its top left clockwise), straightened: each
    // corner goes to the canvas's corner, and the lines between go straight. The
    // mapping is the projective one, which is how a camera sees a flat page at a
    // slant, so the page's own straight lines (its staves, its barlines) come out
    // straight and evenly spaced too.
    //
    // For each pixel of the canvas, at (u, v) as fractions of its width and height,
    // the point of @source it shows is
    //   x = (a u + b v + c) / (g u + h v + 1),  y = (d u + e v + f) / (g u + h v + 1)
    // with a..h worked out from the corners as in Heckbert, "Fundamentals of Texture
    // Mapping and Image Warping" (1989), section 2.2.3, "square to quadrilateral".
    // The color there is blended from the four pixels around it (bilinear), so the
    // result doesn't look jagged.
    let [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad;
    let dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
    let dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
    let g = 0, h = 0;
    if (dx3 || dy3) { // Not a parallelogram: the mapping has perspective.
      let det = dx1 * dy2 - dx2 * dy1;
      g = (dx3 * dy2 - dx2 * dy3) / det;
      h = (dx1 * dy3 - dx3 * dy1) / det;
    }
    let a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0;
    let d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0;

    let sw = source.width, sh = source.height;
    let reader = document.createElement("canvas");
    reader.width = sw;
    reader.height = sh;
    let readerContext = reader.getContext("2d");
    readerContext.drawImage(source, 0, 0);
    let src = readerContext.getImageData(0, 0, sw, sh).data;
    let { width, height } = canvas;
    let context = canvas.getContext("2d");
    let image = context.createImageData(width, height), out = image.data;
    for (let row = 0, o = 0; row < height; row++) {
      let v = (row + 0.5) / height;
      for (let col = 0; col < width; col++, o += 4) {
        let u = (col + 0.5) / width;
        let w = g * u + h * v + 1;
        // The point's position among the source's pixels, whose centers are at +0.5.
        let x = (a * u + b * v + c) / w - 0.5, y = (d * u + e * v + f) / w - 0.5;
        let ix = Math.min(Math.max(Math.floor(x), 0), sw - 2), iy = Math.min(Math.max(Math.floor(y), 0), sh - 2);
        let fx = Math.min(Math.max(x - ix, 0), 1), fy = Math.min(Math.max(y - iy, 0), 1);
        let i00 = (iy * sw + ix) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
        for (let k = 0; k < 3; k++) {
          let top = src[i00 + k] + (src[i10 + k] - src[i00 + k]) * fx;
          let bottom = src[i01 + k] + (src[i11 + k] - src[i01 + k]) * fx;
          out[o + k] = top + (bottom - top) * fy;
        }
        out[o + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  }

  async edit(shot, onUse) {
    // Show @shot's original in the corner editor, with its corners to drag, and three
    // buttons below: Retake, which throws the shot away and goes back to the camera;
    // Review, which shows the still the corners make (see review); and Use, which
    // keeps the corners as they are and calls @onUse with the still, a canvas.
    //
    // The editor is a Fabric canvas (see editorCanvas) holding the original as a
    // fabric.Image, fitted to the view. The image can't be moved, scaled or turned:
    // its only controls are its four corners (see cornerControls), which it keeps,
    // in its own pixels, as image.quad, and joins with an outline drawn over it.
    this.endEdit();
    this.editing = shot;
    let { rawWidth: rw, rawHeight: rh } = shot;
    let canvas = this.editorCanvas();
    let image = new fabric.Image(shot.raw, {
      originX: "center", originY: "center",
      lockMovementX: true, lockMovementY: true, lockScalingX: true, lockScalingY: true, lockRotation: true,
      hasBorders: false, hoverCursor: "default",
      // A corner's hit area: its ring (see cornerControls) and a margin round it, the
      // larger for a finger.
      cornerSize: 40, touchCornerSize: 56,
    });
    image.quad = (shot.corners ?? [[0, 0], [rw, 0], [rw, rh], [0, rh]]).map(([x, y]) => [x, y]);
    image.controls = ScannerView.cornerControls();
    image._render = function (ctx) {
      // Draw the image, dim the part of it outside the corners, which won't be kept,
      // then draw the outline joining the corners: white, with a dark shadow to show
      // on any picture. The context is in the image's own pixels, centered, so the
      // line's width is divided by the image's scale to come out the same on screen
      // whatever the scale.
      fabric.Image.prototype._render.call(this, ctx);
      let [w, h] = [this.width / 2, this.height / 2];
      ctx.save();
      ctx.beginPath();
      ctx.rect(-w, -h, this.width, this.height);
      this.quad.forEach(([x, y], i) => ctx[i ? "lineTo" : "moveTo"](x - w, y - h));
      ctx.closePath();
      ctx.fillStyle = "#0008";
      ctx.fill("evenodd"); // The image's rectangle, less the four-sided shape within it.
      ctx.restore();
      ctx.save();
      ctx.lineWidth = 1.5 / this.scaleX;
      ctx.strokeStyle = "#fff";
      ctx.shadowColor = "#000";
      ctx.shadowBlur = 2;
      ctx.beginPath();
      this.quad.forEach(([x, y], i) => ctx[i ? "lineTo" : "moveTo"](x - this.width / 2, y - this.height / 2));
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    };
    this.image = image;
    this.elm.classList.add("Scanner-editing");
    // The bar below the picture holds the editor's buttons instead of its own (see
    // the CSS).
    for (let elm of [this.editor, this.editBar]) elm.classList.remove("void");
    canvas.add(image);
    this.fitEditor();
    canvas.setActiveObject(image);
    let props = { Review: false };
    let buttons = new ButtonGroup(props, {
      Retake: { svg: "Cancel" },
      Review: { svg: "Review", onOff: true },
      Use: { svg: "OK" },
    }, async (_e, _prop, tag) => {
      if (tag == "Retake") return this.endEdit();
      if (tag == "Review" && !props.Review) return this.review(null); // Back to the corners.
      if (this.using) { // A tap while Review or Use is still at work is ignored.
        if (tag == "Review") { props.Review = false; buttons.refresh(); }
        return;
      }
      this.using = true;
      try {
        let still = await this.still(shot);
        if (this.editing != shot) return; // Retaken meanwhile.
        if (tag == "Review") this.review(props.Review ? still : null); // Unless turned off meanwhile.
        else await onUse(still);
      } finally {
        this.using = false;
      }
    });
    this.editButtons.replaceChildren(buttons.elm);
  }

  async still(shot) {
    // Make the still from @shot with the corners as they are in the editor (see
    // render), and resolve to it, a canvas. Corners left at the picture's own
    // corners, without the Page guide, are no corners at all: the whole picture, as
    // it was. The last still made is kept with the corners it was made from, so Use
    // after Review, with the corners unmoved, doesn't make it again.
    let { rawWidth: rw, rawHeight: rh } = shot;
    let quad = this.image.quad;
    let whole = !shot.page && quad.every(([x, y], i) => x == [0, rw, rw, 0][i] && y == [0, 0, rh, rh][i]);
    shot.corners = whole ? null : quad.map(([x, y]) => [x, y]);
    let key = JSON.stringify(shot.corners);
    if (shot.still?.key != key) shot.still = { key, canvas: await ScannerView.render(shot) };
    return shot.still.canvas;
  }

  review(still) {
    // Show @still, a canvas, in place of the corner editor, as Use would keep it; or,
    // with @still null, hide it and show the editor again, its corners where they
    // were. The still is copied onto the view's own canvas, which is fitted to the
    // view by the CSS.
    let preview = this.preview;
    preview.classList.toggle("void", !still);
    if (!still) return;
    preview.width = still.width;
    preview.height = still.height;
    preview.getContext("2d").drawImage(still, 0, 0);
  }

  editorCanvas() {
    // The corner editor's Fabric canvas, made the first time it's needed, then kept.
    // Its one object, the shot's image, is always the selected one, so its corners
    // always show: a tap beside the image, which would otherwise deselect it, selects
    // it again.
    if (this.fabricCanvas) return this.fabricCanvas;
    let canvas = new fabric.Canvas(this.editorElm, {
      enablePointerEvents: true,
      allowTouchScrolling: false, // As for a page's canvas (see Pg.inflate in score.js).
      selection: false, // No rubber-band selection: there's nothing else to select.
    });
    canvas.on("selection:cleared", () => {
      if (this.image?.canvas) canvas.setActiveObject(this.image).requestRenderAll();
    });
    // While a corner is dragged (see cornerControls), the magnifier is drawn over
    // everything else, after each render, so it follows the drag (see paintLoupe).
    canvas.on("after:render", ({ ctx }) => {
      let image = this.image;
      if (image?.canvas && image.dragging != null) this.paintLoupe(ctx, image, image.dragging);
    });
    // At the end of a drag, the magnifier goes, and where the corners can be pressed
    // is worked out again (see setCoords).
    canvas.on("mouse:up", () => {
      if (this.image?.dragging == null) return;
      this.image.dragging = null;
      this.image.setCoords();
      canvas.requestRenderAll();
    });
    return (this.fabricCanvas = canvas);
  }

  // How much larger than on the editor the magnifier shows the picture (but never
  // larger than the original's own pixels).
  static loupeZoom = 4;

  static cornerPoint(image, i) {
    // Where the corner @i of the editor's @image is on the canvas: its point in the
    // image's pixels, taken to the image's centered coordinates, then through the
    // image's own transform (its place and scale). The canvas is never zoomed or
    // panned, so that's the canvas's own coordinates.
    let [x, y] = image.quad[i];
    return fabric.util.transformPoint(new fabric.Point(x - image.width / 2, y - image.height / 2), image.calcTransformMatrix());
  }

  static loupeBox(image) {
    // Where the magnifier is drawn on the canvas: { x, y, size }, its center and its
    // side. It's always in the middle of the canvas, whichever corner is dragged, a
    // square 40% of the canvas's shorter side, within limits. A page framed as the
    // guide suggests has its corners out toward the edges, so the middle is clear of
    // the finger; a corner dragged into the middle is a sign of a page badly framed,
    // or of a corner wrongly placed.
    let { width, height } = image.canvas;
    return { x: width / 2, y: height / 2, size: clamp(0.4 * Math.min(width, height), 120, 260) };
  }

  paintLoupe(ctx, image, i) {
    // Draw the magnifier for the corner @i on the editor's canvas (@ctx, in CSS
    // pixels): a square (see loupeBox) showing the original around the corner,
    // magnified (see loupeZoom), dimmed outside the corners and with the outline, as
    // the editor shows it, and cross hairs at its center on the corner's exact point.
    let { x: cx, y: cy, size } = ScannerView.loupeBox(image), half = size / 2;
    let zoom = Math.min(ScannerView.loupeZoom * image.scaleX, 1);
    let [x, y] = image.quad[i];
    let quadPath = () => image.quad.forEach(([qx, qy], j) => ctx[j ? "lineTo" : "moveTo"](qx, qy));
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - half, cy - half, size, size);
    ctx.fillStyle = "#000";
    ctx.fill();
    ctx.clip();
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(zoom, zoom);
    ctx.translate(-x, -y);
    ctx.drawImage(image.getElement(), 0, 0);
    ctx.beginPath();
    ctx.rect(0, 0, image.width, image.height);
    quadPath();
    ctx.closePath();
    ctx.fillStyle = "#0008";
    ctx.fill("evenodd"); // The image's rectangle, less the four-sided shape within it.
    ctx.beginPath();
    quadPath();
    ctx.closePath();
    ctx.lineWidth = 1.5 / zoom;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    ctx.restore();
    // The cross hairs, with a gap at the center so the point itself shows. They're
    // white, edged with a dark shadow, to show on paper and on a dark background.
    ctx.shadowColor = "#000";
    ctx.shadowBlur = 2;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(cx + dx * 5, cy + dy * 5);
      ctx.lineTo(cx + dx * 22, cy + dy * 22);
    }
    ctx.stroke();
    ctx.restore();
    // The rim, outside the clip, so all of its width shows.
    ctx.save();
    ctx.shadowColor = "#000";
    ctx.shadowBlur = 3;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - half, cy - half, size, size);
    ctx.restore();
  }

  fitEditor() {
    // Size the editor's canvas to the view, and fit the image in it, centered, inside
    // a margin as wide as a corner's reach, so a corner at the picture's edge has all
    // of its ring on screen, to be grabbed.
    if (!this.editing) return;
    let canvas = this.fabricCanvas, image = this.image;
    let { clientWidth: width, clientHeight: height } = this.editor;
    canvas.setDimensions({ width, height });
    let margin = 26;
    let scale = Math.max(0.01, Math.min((width - 2 * margin) / image.width, (height - 2 * margin) / image.height));
    image.set({ left: width / 2, top: height / 2, scaleX: scale, scaleY: scale });
    image.setCoords();
    canvas.requestRenderAll();
  }

  static cornerControls() {
    // The corner editor image's four controls, one for each of its corners (see
    // edit), from its top left clockwise. Each is drawn as a ring around its corner's
    // exact point, with a dot at the point. A drag moves the corner by as much as the
    // pointer moves, so the corner doesn't jump to the pointer when its ring is
    // pressed off center, and keeps it on the image.
    let controls = {};
    for (let i = 0; i < 4; i++) controls["corner" + i] = new fabric.Control({
      actionName: "corner",
      cursorStyle: "crosshair",
      positionHandler: (_dim, _matrix, image) => ScannerView.cornerPoint(image, i),
      // Fabric gives the pointer (@x, @y) in the canvas's coordinates, and keeps
      // where it went down as transform.ex, ey. The corner's place when the drag
      // began is kept on the transform too, made fresh for each drag.
      actionHandler: (_e, transform, x, y) => {
        let image = transform.target;
        image.dragging = i; // For the magnifier (see paintLoupe).
        let [startX, startY] = (transform.cornerStart ??= image.quad[i].slice());
        image.quad[i] = [
          clamp(startX + (x - transform.ex) / image.scaleX, 0, image.width),
          clamp(startY + (y - transform.ey) / image.scaleY, 0, image.height),
        ];
        return true;
      },
      render: (ctx, left, top) => {
        ctx.save();
        ctx.shadowColor = "#000";
        ctx.shadowBlur = 2;
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#fff";
        ctx.fillStyle = "#fff3";
        ctx.beginPath();
        ctx.arc(left, top, 11, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
        ctx.shadowColor = "transparent";
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(left, top, 2, 0, 2 * Math.PI);
        ctx.fill();
        ctx.restore();
      },
    });
    return controls;
  }

  endEdit() {
    // Close the corner editor, if it's showing, and go back to the camera. The shot's
    // image is taken off the editor's canvas, which lets go of the original.
    if (!this.editing) return;
    this.editing = null;
    let image = this.image;
    this.image = null; // First, so taking the image off doesn't select it again (see editorCanvas).
    this.fabricCanvas.remove(image);
    this.fabricCanvas.requestRenderAll();
    this.elm.classList.remove("Scanner-editing");
    for (let elm of [this.editor, this.editBar, this.preview]) elm.classList.add("void");
    this.paintGuide(); // The picture's size may have changed while the editor showed.
  }

  get shotList() {
    // The Merge cell's shots, in page order, each a used still: {blob, url, width,
    // height} (see snap). Kept on the cell, not here, so they outlive this panel.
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
    // Show the shots in the strip. With none, the Merge button is hidden, as there's
    // nothing to merge.
    let shots = this.shotList;
    this.shots.replaceChildren(...shots.map((shot) =>
      helm(`<div class="Scanner__shot"><img src="${shot.url}"><div class="Scanner__remove">×</div></div>`)));
    this.mergeButton.style.visibility = shots.length ? "visible" : "hidden";
  }

  async merge() {
    // Make the shots into a pdf (see photoPdf) and hand it to the Merge cell, as
    // opening a pdf file does (see activateMerge), then close the panel, so the user
    // can tap the page to merge at. The range is marked as photos, so the Merge
    // dialog (see layout.js) leaves out Ink, as photos have no annotations. A shade
    // says to wait while the pdf is made: a few photos take a moment, many longer.
    // The strip is emptied only once the pdf is made: were making it to fail, the
    // shots would still be there to try again.
    let shots = this.shotList;
    if (!shots.length) return;
    let count = shots.length, pdfData;
    _shade_.show("Making pages...", 50);
    try {
      pdfData = await ScannerView.photoPdf(shots);
    } finally {
      _shade_.hide();
    }
    for (let shot of shots.splice(0)) URL.revokeObjectURL(shot.url);
    this.paintShots();
    _menu_.rings.page.cells.merge.range = { from: 1, to: count, pgKnt: count, numbers: { prelim: 0, first: 1 }, photos: true };
    activateMerge(pdfData, count == 1 ? "1 photo" : `${count} photos`);
    this.panel.hide();
  }

  static async photoPdf(photos) {
    // Resolve to a pdf (its bytes) with a page for each of @photos, as the strip keeps
    // them: { blob, width, height }, the blob a JPEG of width x height pixels (see
    // render). Each page has its photo's shape, as large as fits in the page size
    // setting (see pageSize), and the photo fills it. With "Match Score" that's the
    // score's frame (see class Pg in score.js), so merging a photo never makes the
    // frame bigger. The JPEG is embedded as it is, not decoded and encoded again, so
    // the pdf is about as large as the photos.
    let { PDFDocument } = PDFLib;
    let doc = await PDFDocument.create();
    let [frameWidth, frameHeight] = ScannerView.pageSize();
    for (let { blob, width, height } of photos) {
      let image = await doc.embedJpg(await blob.arrayBuffer());
      let scale = Math.min(frameWidth / width, frameHeight / height);
      let page = doc.addPage([width * scale, height * scale]);
      page.drawImage(image, { x: 0, y: 0, width: width * scale, height: height * scale });
    }
    return await doc.save();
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
