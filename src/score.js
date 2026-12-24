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

import { clamp, clearChildren, delay, dialog, fontUnmap, getBox, helm, inflate, listen, rotatePoint, Schedule, toast, unlisten } from "./common.js";
import { Grid } from "./canvas.js";
import { Layout } from "./layout.js";
import { Panel, panels, EditPanel } from "./panel.js";
export { Grid, Pg, Score };

// -skip

// Building a pdf (to save or print a score) can take a while, so the user can cancel it: the
// shade's Cancel button (see Score.toPdf) sets window.cancelPdf, and the build stops at its next
// call to checkCancel(), which throws if the flag is set (and clears it, for the next build).
window.cancelPdf = false;
function checkCancel() {
  if (!window.cancelPdf) return;
  window.cancelPdf = false;
  throw new Error("PDF save cancelled by user", { cause: "cancelled" });
}

{
  // pdf-lib's save() can't call checkCancel, but it calls setTimeout periodically (between
  // steps, in waitForTick): so setTimeout is monkey-patched to check first, s.t. a cancel
  // interrupts save() too.
  // NOTE: this is potentially dangerous because of other uses
  // of settimeout (rare in this codebase, and carefully reviewed).
  let sto = window.setTimeout;
  window.setTimeout = function(callback, delay, ...args) {
    checkCancel();
    return sto(callback, delay, ...args);
  }
}


/**
class Pg
  Represents a page in a score.  Named Pg, not Page, and its instances
  generally referred to as pg's, not pages: this is to clearly
  distinguish the class and its instances from more informal uses of
  the term page.

  Page points: the coordinates a pg's ink, size, crop and content box are measured in.
  The unit is the PDF point (1/72 inch), on the page as shown: its /Rotate applied
  (a quarter-turned page's width and height swap), origin at its top-left corner,
  y down, uncropped, and the same at any zoom. They're not the pdf's own
  coordinates (origin at the lower left, unrotated, the page box's own offset):
  toPdf maps one to the other. On screen, the canvas's viewport transform maps them
  to pixels (see setCropVpt).

  The frame: the space a layout gives every page of the score, so that pages of
  different sizes line up. It's score.maxWidth x score.maxHeight (in page points, at
  zoom 1): as wide as the score's widest page and as tall as its tallest. In a score
  that mixes portrait and landscape pages, that's no single page's size. Score.pgRefresh
  works it out again whenever pages are added, cut or turned. Each page is stretched
  and padded to fill it (see setZoom).
**/

class Pg {
  // Podium's custom properties on fabric objects. fabric drops unknown
  // properties on serialize unless they're listed, so EVERY serialization
  // (toJson, and the undo snapshots) must pass this list: "flatten" (see
  // flattenObjects; toPdf relies on it), "podiumType" (the tool that made the
  // object: pencil/pen/rastrum/...; control rendering keys off it, see
  // canvas.js), "podiumStash" (the tool settings it was drawn with, which
  // its panel loads when it is selected), and "layerId" (which layer the
  // annotation belongs to: see Score.layers). There must be only this one list: a
  // second static customProps further down the class would silently replace it.
  static customProps = ["flatten", "podiumType", "podiumStash", "layerId"];

  // Default color used to pad pages < maxWidth and/or maxHeight:
  static paddingColor = "#fff";
  // Max size (width OR height) of Pg thumbnails, in px  
  static thumbSize = 192;
  // Thumbnail renders take turns, one step every other frame (see renderThumb): each step is
  // chained onto this promise, the end of the queue. It starts as an already-resolved promise, so
  // the first step runs at once.
  static thumbTurn = Promise.resolve();
  // Limits on a crop window's width (see cropBy): never less than cropMin of the page (of its
  // width, or of its height in the frame's shape, whichever is smaller), nor more than cropMax
  // times the frame (see class Pg). A crop read from a saved score must meet cropMin too (see
  // cropOf).
  static cropMin = 1 / 64;
  static cropMax = 4;
  // The most, in degrees either way, that straightening (see tiltBy) turns a page's printed
  // content. A page that's further off than that needs a quarter turn instead (see turnBy).
  static tiltMax = 45;
  // Auto crop (see contentBox, autoCrop): to find a page's printed content, the page is drawn
  // autoSize px along its longer side, and the crop then leaves a margin of autoMargin times the
  // page's longer side around that content.
  static autoSize = 400;
  static autoMargin = .004;

  constructor(score, width, height, json, mozPn = null, background = null) {
    //  @score: reference to Score instance this Pg is part of
    //  @width: page width in page points (see above)
    //  @height: page height in page points
    //  @json: json object representaton of fabric canvas
    //  @mozPn Iff page loaded from a pdf file, this is the pdf file's page number
    //  (1-based). When this value is 0, it means the page was newly
    //  created, and does not have a "backing" file in the pdf.
    //  @background: optional, the pg's background color, as #rrggbb or #rrggbbaa. Used only
    //   for a pg with no pdf page behind it, such as a New score's: shown, and painted in when
    //   saved.
    this.background = background;
    this.canvas = null; // fabricjs canvas
    this.isCut = false; // marker for pgs that are "cut" in the gui
    this.bookmark = null; // Color string if this pg is bookmarked, else null
    this.box = null; // For a pg with a pdf page: that page's own box, [x0, y0, x1, y1] in pdf
      // coordinates. That's the box it had before Podium saved a crop over it as its CropBox (see
      // Pg.viewport, toPdfAux). Null for a pg with no pdf page.
    this.crop = null; // The page's crop, made when it's first cropped: { on, x, y, w, h, a }. While
      // on, the window x, y, w, h (in page points: see cropBy) is the part of the page shown. a, if
      // set, is the angle in degrees its printed content is turned to straighten it (see tiltBy).
      // A crop that's off keeps its window, so turning it back on restores it.
    this.deferred = false; // true while pdf rendering deferred for non-blocking
    this.editable = false;
    this.elm = null; // shortcut for this.canvas.wrapperEl: the base element of the fabric canvas dom
    this.grid = null; // Grid instance, if any
    this.inflated = false; // true iff a fabricjs canvas is currently available
    this.inflatePromise = null;
    this.inflateCtrl = null;
    this.renderPromise = null; // see renderIfNeeded()
    this.inUse = false; // marker for class Score's caching algorithm
    this.legacyStamps = false; // True iff this pg's page was saved by a PODIUM that didn't mark its
      // stamps (see toPdfAux), so that its unmarked Stamp annotations are taken to be PODIUM's ink.
      // Set from the page's json when the score is opened (see Score.initAux).
    this.score = score;
    this.height = height;
    this.json = json;
    this.mozCanvas = null;
    this.mozPn = mozPn;
    this.stretch = 1; // How much the page is enlarged to fill the frame: see setZoom.
    this.thumbUrl = null;
    this.thumbVersion = 0;
    this.turn = 0; // quarter turns clockwise added to its pdf page's own rotation (see turnBy), until saved
    this.tempHolds = 0; // number of in-progress toPdf/getThumbElm calls using this pg
    this.suppressStateChange = false;
    this.width = width;
    this.undoStack = [];
    this.zoom = 1;
    return this;
  }

  async renderPdf(canvas = this.canvas, signal = this.inflateCtrl?.signal) {
    // If this page is used to display pdf content (the usual case),
    // then this function renders that pdf to a dom canvas instance
    // referenced as this.mozCanvas (short for mozilla pdf library
    // canvas). The code could have rendered the pdf directly into
    // the fabricjs as a fabric "background image", but that route
    // was found to have poorer resolution than using a dedicated
    // dom canvas, sigh.
    // @canvas is the page's fabric canvas, which holds its ink. Inflation passes the one it is
    // building, before this.canvas is set; a re-render of an inflated page (a new Display Quality,
    // a new crop) uses the page's own, by default. (The Details panel once called this with no
    // canvas, so each re-render failed at the end, at canvas.renderAll().)
    if(this.score.disposed) throw new DOMException("Score disposed", "AbortError");
    if(!this.score.mozDoc) return;
    let mozPg = await this.score.mozDoc.getPage(this.mozPn);
    if(this.score.disposed || signal?.aborted)
      throw new DOMException("Inflation aborted", "AbortError");
    let q = this.score.quality;
    let box = this.box ?? mozPg.view;
    // Draw only the part of the page this pg shows (its croppedRect(): the whole page unless it's
    // cropped), at the resolution resOf() gives it. The viewport adds the quarter turns not yet
    // saved (see turnBy), and the transform the straightening angle, if any (see tiltBy, tilted).
    let v = this.croppedRect(), k = q * this.resOf(v), [emWidth, emHeight] = this.emSize();
    let viewport = Pg.viewport(mozPg, box, { scale: k, offsetX: -v.x * k, offsetY: -v.y * k }, this.turn);
    // helm builds elements in a separate template document. A canvas left there draws no text,
    // because the pdf's fonts are loaded into this document, so adopt it into this one first.
    let mozCanvas = document.adoptNode(helm(`<canvas width="${Math.round(v.w * k)}" height="${Math.round(v.h * k)}"
      style="width:${emWidth};height:${emHeight};font-size:1em"></canvas>`));
    [mozCanvas.crop, mozCanvas.turn] = [v, this.turn];
    // A re-render, such as of a new crop, swaps canvases only once drawn, so it doesn't flash.
    let old = this.mozCanvas;
    if (!old) canvas.wrapperEl.append(this.mozCanvas = mozCanvas);
    let ctx = mozCanvas.getContext("2d", { willReadFrequently: true });
    let renderTask = this.renderTask = mozPg.render({
      annotationMode: pdfjsLib.AnnotationMode.DISABLE,
      canvasContext: ctx,
      viewport: viewport,
      transform: this.tilted(v, k),
    });
    try {
      await renderTask.promise;
    } catch(err) {
      // deflate() cancels an in-flight render: report that as the AbortError that
      // callers already expect, not pdf.js's own RenderingCancelledException.
      if(err?.name == "RenderingCancelledException") throw new DOMException("Render cancelled", "AbortError");
      throw err;
    } finally {
      if(this.renderTask === renderTask) this.renderTask = null;
    }
    if (old) {
      if (this.mozCanvas !== old) return; // deflated meanwhile
      old.replaceWith(this.mozCanvas = mozCanvas);
      old.width = old.height = 0;
    }
    // Move the ink to the crop the pdf was just drawn at, so the two switch to a new crop together
    this.setCropVpt(canvas, mozCanvas.crop);
    canvas.renderAll();

    // Detect silently-broken PDFs (e.g. non-standard compression or missing fonts).
    // These trigger the onUnsupportedFeature callback during loading or rendering.
    if (this.mozPn == 1 && !this.score.brokenPDFWarned && this.score.unsupportedFeatures?.size > 0) {
      let unsupported = window.pdfjsLib.UNSUPPORTED_FEATURES;
      let fatal = [unsupported?.font, unsupported?.jbig2, unsupported?.jpeg2000].filter(v => v !== undefined);
      if (Array.from(this.score.unsupportedFeatures).some(f => fatal.includes(f))) {
        this.score.brokenPDFWarned = true;
        dialog("Warning: This PDF uses advanced features (e.g. non-native compression or fonts) that may not be fully supported in a web browser and may not render correctly.", { OK: { svg: "OK" } });
      }
    }

    this.rendering = false;
    this.setZoom(this.zoom);
  }

  async inflate(render = true, nonblocking = true) {
    // To conserve memory, Pg instances are stored "deflated", and only
    // "inflated" when they are to be actively displayed on screen in
    // a layout.
    // @render when false, the pg is fully inflated, but the pdf is not
    // actually rendered.  This is used when a Pg that is currenly  not
    // on-screen needs to be inflated for serialization of for printing:
    // in this case, there is no need to actually render the Pg.
    // @nonblocking when true, this.canvas is immediately set to a div,
    //   and the inflation will be deferred. After
    //   the inflation finishes, the div is replaced by the fabric
    //   canvas's container div.
    if(this.score.disposed) return this;
    // A page with no pdf has nothing slow to render, but loading its annotations can still wait
    // (e.g. for an image): it has no placeholder, so wait, s.t. a layout always gets an elm to mount
    if(!this.mozPn) nonblocking = false;
    if(this.inflatePromise) {
      if(nonblocking) {
        // An inflation is already in flight. If it's a blocking one (e.g. toPdf's), it
        // created no placeholder, and may not render the pdf: the caller (a layout) needs
        // an elm to mount now, and the pdf drawn once the inflation completes.
        if(!this.elm) this.setPlaceholder();
        if(render) this.inflatePromise.then(() => this.renderIfNeeded());
        return this;
      }
      await this.inflatePromise;
      if(this.score.disposed) return this;
    }
    if (this.inflated) {
      if(render) {
        let rendered = this.renderIfNeeded();
        if(!nonblocking) await rendered;
      }
      return this;
    }
    this.inflateCtrl = new AbortController();
    if(this.mozPn && nonblocking) {
      // Pages backed by mozilla pdf pages can take a long time to render, blocking the ui.
      // To improve the ui experience, if nonblocking is true (the default), pdf rendering
      // is done s.t. it doesn't block the ui. In this case, we immediately create a "fake" canvas
      // to show, leaving the rendering of pdf to a true canvas until after inflatePromise resolves.
      this.setPlaceholder();
    }
    let pending = this.inflateAux(render).catch(err => {
      if(err.name == 'AbortError') return; // expected when navigation cancels inflation
      if(nonblocking) console.warn(`Failed to background load/render page ${this.mozPn}:`, err);
      else throw err;
    }).finally(() => {
      if(this.inflatePromise === pending) this.inflatePromise = null;
    });
    this.inflatePromise = pending;
    if(!nonblocking) await pending;
  }

  setPlaceholder() {
    // Show a "fake" canvas (really, a simple div-within-a-div (so we can set the font-size
    // without effecting the size of the outer div)) until the pg's inflation completes,
    // at which point inflateTracked replaces it with the fabric canvas's container div.
    this.deferred = true;
    this.canvas = helm(`<div style="text-align:center;color:#eee;background:white;font-family:Brava"><div style="font-size:5em;"><div></div>`);
    this.elm = this.canvas;
    this.elm.pg = this; // backref on the placeholder too: it's mounted into layouts
      // immediately, while the real canvas (which also sets .pg) only replaces it
      // later in the background. Without this, a concurrent ScrollLayout.pgMount
      // iterating the sash finds a .pg-less child → pgUnuse(undefined) crash.
    this.style = this.elm.style; // convenient shorthand
  }

  renderIfNeeded() {
    // A pg inflated with render == false (by toPdf) has no pdf drawn. If a layout
    // has since started displaying it, draw its pdf now.
    if(!this.inflated || !this.mozPn || this.mozCanvas) return Promise.resolve();
    this.renderPromise ??= this.renderPdf(this.canvas).catch(err => {
      if(err.name != 'AbortError') console.warn(`Failed to render page ${this.mozPn}:`, err);
    }).finally(() => this.renderPromise = null);
    return this.renderPromise;
  }

  async inflateAux(render) {
    let pending = this.inflateTracked(render);
    this.score.pendingInflates.add(pending);
    try {
      return await pending;
    } finally {
      this.score.pendingInflates.delete(pending);
    }
  }

  async inflateTracked(render) {
    let canvas;
    let signal = this.inflateCtrl?.signal;
    try {
      let checkAbort = () => { if(signal?.aborted || this.score.disposed)
        throw new DOMException("Inflation aborted","AbortError");}
      checkAbort();
      if(!this.inUse) { // yield to inUse pages
         await new Promise(resolve => delay(1, resolve));
         checkAbort();
      }
  
      let domCanvas = document.createElement("canvas");
      // allowTouchScrolling needs to be false, else certain browers (chrome mobile, at
      // least) will create an "Intervention event", trying to scroll, when we've
      // explicitly "preventDefault() touchmove on body in main.js.
      canvas = new fabric.Canvas(domCanvas, {
          enablePointerEvents: true,
          allowTouchScrolling: false, // Required!
          imageSmoothingEnabled: false,
          moveCursor: 'none', // Hide cursor when moving objects for better placement
          perPixelTargetFind: true, // More accurate selection based on actual pixels, not bounding box
      });
      checkAbort();
  
      // Setting both *without* cssOnly (in implicit px's), then *with* cssOnly
      // (in explicit em's) creates a canvas that can be resized by simply changing
      // its font size. Not sure why, seems to be a fabricjs oddity.
      canvas.setDimensions({
          width: this.width,
          height: this.height,
      });
  
      canvas.setDimensions( {
          width: this.width / _pxPerEm_ + "em",
          height: this.height / _pxPerEm_ + "em",
      }, { cssOnly: true } );
  
      if (this.json) {
        // Fonts renamed or dropped in 3.0 (licences): Vercetti (no public distribution) becomes
        // Helvetica, the Text tool's Bravura (a reserved name) is now Music Symbols, and the
        // music font's CSS family, once "Bravura", is "Brava" (see build_font.py)
        let renamed = { Vercetti: "Helvetica", Bravura: "Music Symbols" };
        let families = { Vercetti: "Helvetica", Bravura: "Brava" };
        let family = (style) => {
          if (Object.hasOwn(families, style?.fontFamily ?? "")) style.fontFamily = families[style.fontFamily];
        };
        let rename = (objs) => objs?.forEach?.((obj) => {
          family(obj);
          // A textbox's per-character styles: [{start, end, style}] (fabric 5.3), or {line: {char: style}}
          let styles = obj?.styles;
          if (Array.isArray(styles)) styles.forEach((run) => family(run?.style));
          else for (let line of Object.values(styles ?? {})) for (let style of Object.values(line ?? {})) family(style);
          if (Object.hasOwn(renamed, obj?.podiumStash?.font ?? "")) obj.podiumStash.font = renamed[obj.podiumStash.font];
          rename(obj?.objects);
        });
        rename(this.json.objects);
        await new Promise((resolve, reject) =>
          canvas.loadFromJSON(this.json, () => resolve()));
        Pg.applyFlatten(canvas);
        if (this.mozPn) canvas.backgroundColor = null; // From a file saved before toPdfAux dropped it: it would hide the pdf page.
        this.applyLayers(canvas); // dim/lock per layer; migrate untagged ink
      }
      checkAbort();

      if (render && this.mozPn) {
         await this.renderPdf(canvas);
         if(signal?.aborted) {
           this.mozCanvas?.remove();
           throw new DOMException("Inflation aborted","AbortError");   
         }
      }
      else if (this.background) canvas.setBackgroundColor(this.background);
  
      canvas.requestRenderAll();
      this.json = null; // allow quick garbage collection
      this.elm = canvas.wrapperEl; // convenience shortcut
      this.elm.pg = this; // convenience for accesing pg from dom
      this.style = this.elm.style; // convenient shorthand
  
      if(this.deferred) {
        // The layout has been showing a placeholder (see setPlaceholder) while the pdf rendered.
        // Give the fabric canvas's element the styles the layout set on the placeholder (its
        // position, its clip, and its padding: see setZoom), then swap it in for the placeholder.
        ["left","right", "top","bottom","position","clipPath","borderWidth","borderStyle","borderColor"].forEach((style) =>
          this.elm.style[style] = this.canvas.style[style]);
        this.canvas.replaceWith(this.elm);
        this.deferred = false;
      }
      this.canvas = canvas;
      this.canvas.pg = this; // convenience for fetching Pg from it's canvas
      let stateChanged = false; // flag to indicate canvas state has changed s.t. it needs to be pushed to the undoStack
  
      canvas.on("mouse:down:before", async (opts) => {
        opts.e.taken = true ;
        if(_menu_.activeRing.key == "ink" && _menu_.activeRing.activeCell)
          _menu_.pgEvent(opts, this);
      });
  
      canvas.on("mouse:up", opts => {
        if(stateChanged) pushState();
        stateChanged = false;
        if (_menu_.activeRing.key == "ink" && _menu_.activeRing.activeCell) _menu_.pgUpEvent(opts, this); 
      });
  
      let onSelection = opts => {
        // Allow dragging selection by clicking anywhere in bounding box, not just pixels
        canvas.perPixelTargetFind = false;

        // Ensure only one active selection across all pages
        for (let pg of this.score.pgs) {
          if (pg !== this && pg.inflated && pg.canvas.getActiveObject()) {
            pg.canvas.discardActiveObject();
            pg.canvas.requestRenderAll();
          }
        }

        if (_menu_.activeRing.key == "ink" && _menu_.activeRing.activeCell && ["cut","copy","edit"].includes(_menu_.activeRing.activeCell.key))
         _menu_.pgEvent(opts, this);
        EditPanel.update(this.canvas.getActiveObject()) ;
        Panel.load(this.canvas.getActiveObject());
      };

      canvas.on("selection:created", onSelection);
      canvas.on("selection:updated", onSelection);

      canvas.on('text:editing:entered', (e) => {
        // text box's cursor can be misaligned without this:
        if(e.target && e.target.type == 'textbox') {
          fabric.charWidthsCache = {} ; // clear this cache
          e.target.initDimensions() ;
          e.target.setCoords();
          e.target.selectionStart = e.target.selectionStart;
        }
      });

      canvas.on("selection:cleared", () => {
        canvas.perPixelTargetFind = true;
        EditPanel.update(null) ;
      });


      // Each pg instance has its own undo stack. Initially, the
      // stack has 1 entry: its state *before* anything has been
      // pushed on it.  We need this so that we'll have a state
      // to undo to.
      if(this.undoStack.length == 0) // initialize undo stack on first inflate
        this.undoStack.push(this.serialize(() => canvas.toDatalessObject(Pg.customProps)));
  
      let pushState = this.pushState = () => { // Also called after a change made without a pointer, such as a dropped image.
        stateChanged = false;
        let stack = this.undoStack;
        stack.push(this.serialize(() => this.canvas.toDatalessObject(Pg.customProps)));
        while (stack.length > 10) stack.shift(); // prune
        _menu_.enableCells("ink/undo");
        this.thumbDirty = true;
      };
  
      canvas.on("object:added", (opts) => {
        if(this.suppressStateChange) return; // a reload (undo), not a new annotation
        // New ink always lands on the top layer - it is the only editable one, so
        // this one hook covers every brush, symbol, text and paste in canvas.js.
        // Objects restored by loadFromJSON arrive already tagged. A flattened annotation
        // (pasted with its page, say) belongs to no layer, so it's left untagged.
        if (opts.target && opts.target.layerId == null && !opts.target.flatten)
          opts.target.layerId = this.score.activeLayerId;
        stateChanged = true;
        this.score.inkChanged();
      });
      canvas.on("object:removed", (opts) => {
        if(this.suppressStateChange) return;
        stateChanged = true;
        if (!this.deflating) this.score.inkChanged(); // a teardown isn't an edit
      });

      canvas.on("object:modified", (opts) => { 
        if(!this.suppressStateChange)  stateChanged = true;
      });
  
      this.setCropVpt(canvas);
      this.inflated = true;
      this.setEditable(this.editable); // indicate pg is editable. note: called AFTER setting this.inflated
      this.setZoom(this.zoom);
    }

    catch(error) {
      if(signal?.aborted || this.score.disposed)
        throw new DOMException("Inflation aborted", "AbortError");
      throw error;
    }
    finally {
      // Cancelled inflations never transfer their canvas to the Pg.
      if(canvas && this.canvas !== canvas) canvas.dispose();
    }

  }

  deflate(full = false) {
    // Deflate's a Pg, releasing its resources for garbage collection.
    // @full boolean: iff true, any thumbElm is deleted during deflation.
   if(this.inflateCtrl) {
      this.inflateCtrl.abort();
      this.inflateCtrl = null;
    }
    this.inflatePromise = null ;
    this.renderTask?.cancel();
    if (this.deferred) {
      // Deflated mid-inflation: the aborted inflation will never replace its placeholder
      // (see inflateTracked, which checks for abort before doing so), so drop it here.
      this.elm?.remove();
      this.canvas = this.elm = null;
      this.deferred = false;
    }

    if(full) this.clearThumb();
    if (this.inflated) {
      if(full) this.json = null;
      else this.json = this.toJson();
      // fabric's clear() removes every object one by one, firing object:removed
      // for each. This page is being torn down, not edited: without this flag a
      // page turn would look like the score's ink changing.
      this.deflating = true;
      let { lowerCanvasEl, upperCanvasEl, cacheCanvasEl } = this.canvas, mozCanvas = this.mozCanvas;
      this.canvas.clear();
      this.canvas.dispose();
      // iOS frees a canvas's memory only once it's garbage collected, s.t. a burst of deflates (e.g. a
      // disposed score's, after a merge) can exceed its canvas memory limit, and the next pages drawn
      // stay blank until it is: so free it now.
      for (let c of [lowerCanvasEl, upperCanvasEl, cacheCanvasEl, mozCanvas]) if (c) c.width = c.height = 0;
      this.deflating = false;
      this.elm?.remove();
      this.canvas = null;
      this.mozCanvas?.remove();
      this.mozCanvas = null;
      this.elm = null;
      this.grid = null;
      this.inflated = false;
    }
    return this;
  }

  clearThumb() {
    ++this.thumbVersion; // invalidate any thumbnail still awaiting toBlob()
    if(this.fabUrl) URL.revokeObjectURL(this.fabUrl);
    if(this.pdfUrl) URL.revokeObjectURL(this.pdfUrl);
    this.fabUrl = this.pdfUrl = null;
    this.thumbElm?.remove();
    this.thumbElm = null;
  }

  async getThumbElm(force = false, isCancelled = () => false) {
    if(this.score.disposed || isCancelled()) return null;
    if (!this.thumbElm || force || this.thumbDirty) {
      this.thumbDirty = true;
      let version = ++this.thumbVersion;
      let cancelled = () => this.score.disposed || version !== this.thumbVersion || isCancelled();
      let deflated = !this.inflated;
      // A deflated pdf pg without ink is drawn straight at thumbnail size, with no inflation
      if (deflated && this.mozPn && !this.json?.objects?.length && !this.json?.backgroundImage)
        return await this.makeThumbElm(cancelled, true);
      ++this.tempHolds;
      try {
        if (deflated) await this.inflate(true, false);
        return await this.makeThumbElm(cancelled);
      } finally {
        --this.tempHolds;
        if (deflated) this.tempDeflate();
      }
    }
    return this.thumbElm;
  }

  tempDeflate() {
    // Deflate a pg that was only inflated temporarily (for a thumbnail or pdf),
    // unless it's since been put on-screen: a layout may have called pgUse()
    // while the inflation was in flight, and now owns the pg. Nor while another
    // temporary user (a concurrent toPdf/getThumbElm) still needs it.
    if (!this.inUse && !this.magnifierHold && this.tempHolds == 0) this.deflate();
  }

  async makeThumbElm(cancelled, direct = false) {
    // getThumbElm's body: requires this pg to be inflated, unless @direct (no ink: only its pdf is drawn).
    let score = this.score;
    if(cancelled() || !this.inflated && !direct) return null;

    let scale = Pg.thumbSize / Math.max(score.maxWidth, score.maxHeight);
    let maxW = score.maxWidth * scale, maxH = score.maxHeight * scale;
    let thumbElm = helm(
      `<div class="TableLayout__pg" style="width:${maxW / _pxPerEm_}em;height:${maxH / _pxPerEm_}em;"></div>`);
    thumbElm.style.backgroundColor = Pg.paddingColor;
    if(score.details?.pgFit == "Center" && !this.crop?.on)
      thumbElm.style.backgroundSize = this.croppedRect().w * 100 / score.maxWidth + "%";

    // The thumbnail shows this pg's croppedRect(), scaled by k to fit the thumbnail's box. The pdf
    // and the ink are drawn as separate images, both at that scale, so they line up.
    let v = this.croppedRect(), k = Math.min(maxW / v.w, maxH / v.h), [w, h] = [Math.round(v.w * k), Math.round(v.h * k)];
    let fabBlob = direct ? null : await new Promise(res => this.canvas.toCanvasElement(k / this.resOf(v)).toBlob(res));
    if(cancelled() || !fabBlob && !direct) return null;
    let pdfBlob = null;
    if(this.mozCanvas || direct) {
      // Adopted: see renderPdf.
      let pdfCanvas = document.adoptNode(helm(`<canvas width="${w}" height="${h}"></canvas>`));
      if (direct) {
        try { await this.renderThumb(pdfCanvas, cancelled); }
        catch(err) { if(cancelled()) return null; throw err; }
      }
      else pdfCanvas.getContext("2d").drawImage(this.mozCanvas, 0, 0, w, h);
      pdfBlob = await new Promise(res => pdfCanvas.toBlob(res));
      if(cancelled() || !pdfBlob) return null;
    }

    // Publish both URLs together, after all asynchronous work has completed.
    // The page owns them until replacement or full deflation/disposal.
    if(this.fabUrl) URL.revokeObjectURL(this.fabUrl);
    if(this.pdfUrl) URL.revokeObjectURL(this.pdfUrl);
    this.fabUrl = fabBlob ? URL.createObjectURL(fabBlob) : null;
    this.pdfUrl = pdfBlob ? URL.createObjectURL(pdfBlob) : null;
    thumbElm.style.backgroundImage = [this.fabUrl, this.pdfUrl].filter((url) => url).map((url) => `url('${url}')`).join(", ");
    this.thumbElm = thumbElm;
    this.thumbDirty = false;
    return thumbElm;
  }

  async renderThumb(canvas, cancelled = () => false, k = 8) {
    // Draw this deflated pg's pdf (cropped and straightened, as it's shown) onto thumbnail @canvas,
    // stretched to fill it, as makeThumbElm does with an inflated pg's mozCanvas. It's drawn at @k
    // times the thumbnail's size and then shrunk, because drawn at thumbnail size, pdf.js's minimum
    // line width of 1px turns the staves solid black.
    let mozPg = await this.score.mozDoc.getPage(this.mozPn);
    let box = this.box ?? mozPg.view, v = this.croppedRect();
    let big = document.adoptNode(helm(`<canvas width="${canvas.width * k}" height="${canvas.height * k}"></canvas>`));
    let task = mozPg.render({
      annotationMode: pdfjsLib.AnnotationMode.DISABLE,
      canvasContext: big.getContext("2d"),
      viewport: Pg.viewport(mozPg, box, { scale: 1, offsetX: -v.x, offsetY: -v.y }, this.turn),
      transform: fabric.util.multiplyTransformMatrices([big.width / v.w, 0, 0, big.height / v.h, 0, 0], this.tilted(v)),
    });
    // Thumbnails rendering in parallel (see TableLayout.build) take turns, a step every other frame:
    // else their steps (e.g. drawing a large scan) run back to back, and those shown paint in bunches.
    // Once @cancelled (e.g. the Table build is), the render is too.
    task.onContinue = (cont) => Pg.thumbTurn = Pg.thumbTurn.then(() => new Promise((res) =>
      requestAnimationFrame(() => requestAnimationFrame(() => {
        try { cancelled() ? task.cancel() : cont(); } finally { res(); }
      }))));
    try {
      await task.promise;
      canvas.getContext("2d").drawImage(big, 0, 0, canvas.width, canvas.height);
    }
    finally { big.width = big.height = 0; }
  }

  async clone(inflate = false) {
    // @return a clone of this page.
    // @inflate when true, the clone is inflated, otherwise not.
    let theClone = new Pg(this.score, this.width, this.height, this.toJson() || this.json, this.mozPn, null);
    theClone.crop = this.crop && { ...this.crop };
    theClone.box = this.box;
    theClone.turn = this.turn;
    theClone.legacyStamps = this.legacyStamps; // Its page is the same pdf page, with the same stamps.
    // A copy of the page's thumbnail, unless the thumbnail holds the page's live canvas: then it's
    // the page itself on screen (the Table's active page, and while dragged, mid-drag), and its
    // copy would be an active, maybe unpressable, thumbnail with no contents. Without one, the
    // clone gets a thumbnail made fresh when it's shown.
    if (this.thumbElm && !(this.elm && this.thumbElm.contains(this.elm))) {
      theClone.thumbElm = this.thumbElm.cloneNode();
    }
    if (inflate) await theClone.inflate(true, false);
    return theClone;
  }

  setEditable(bool) {
    // @bool when false, pg is not editable: user interaction on the pg is
    // processed by the score's layout to navigate between pg's.
    // When true, user interaction directly affects the pg, i.e. it is
    // used to add,delete, modify fabricjs objects used as annotations.
    this.editable = bool;
    if (this.inflated) {
      this.canvas.upperCanvasEl.style.pointerEvents = bool ? "auto" : "none";
    }
  }

  setZoom(zoom) {
    // Size this pg's element for @zoom (set by the layout: 1 shows the page at its own size). This
    // is the one place a pg's element is sized. Whatever changes the crop, the score's
    // Center/Expand setting or the zoom calls this again, passing this.zoom when the zoom itself
    // hasn't changed. It works in three steps, each depending on the one before.
    this.zoom = zoom;
    let { w, h } = this.croppedRect(), { maxWidth: W, maxHeight: H } = this.score;

    // 1. The stretch: how much the page's croppedRect() is enlarged to fill the frame (W x H: see
    // class Pg). A cropped page is always stretched to fill it. An uncropped page follows the
    // score's Center/Expand setting (score.details.pgFit, set in the Details panel): Expand
    // stretches it too, while Center leaves it at its own size, centred in the frame by its padding
    // (step 3).
    this.stretch = this.crop?.on || this.score.details?.pgFit == "Expand" ? Math.min(W / w, H / h) : 1;
    if (!this.deferred && !this.inflated) return; // A deflated pg has no element to size.

    // 2. The element's size: the croppedRect() times the stretch and the zoom (see emSize). A
    // deferred pg (its pdf not yet rendered) shows a placeholder div in this.canvas, not a fabric
    // canvas, so it's the div that's sized.
    let [emWidth, emHeight] = this.emSize();
    if (this.deferred) {
      [this.canvas.style.width, this.canvas.style.height] = [emWidth, emHeight];
      this.canvas.style.lineHeight = emHeight;
    }
    else {
      this.canvas.setDimensions({ width: emWidth, height: emHeight }, { cssOnly: true });
      if (this.grid) this.grid.setZoom(zoom);
      if (this.mozCanvas) {
        this.mozCanvas.style.width = emWidth;
        this.mozCanvas.style.height = emHeight;
      }
    }

    // 3. The padding: layouts need every page to take up the same space, the frame. So the element
    // gets a border that makes up the difference between the frame and its stretched
    // croppedRect(), split evenly between the two sides, which keeps the page centred. (Math.max:
    // rounding can give a tiny negative width, which would be invalid css.) A deferred pg's
    // placeholder is padded too, and inflateTracked copies the padding to the fabric canvas when
    // that replaces the placeholder.
    let horz = Math.max(0, ((H - h * this.stretch) * zoom) / 2);
    let vert = Math.max(0, ((W - w * this.stretch) * zoom) / 2);
    Object.assign(this.elm.style, {
      borderWidth: horz / _pxPerEm_ + "em " + vert / _pxPerEm_ + "em",
      borderStyle: "solid",
      borderColor: Pg.paddingColor,
    });

    if (this.deferred) return;
    this.applyCrop();
    return this.canvas.requestRenderAll();
  }

  croppedRect() {
    // The part of the page this pg shows, in page points: its crop, if on, else the whole page
    return this.crop?.on ? this.crop : { x: 0, y: 0, w: this.width, h: this.height };
  }

  resOf(v) {
    // How many canvas pixels per page point to draw rect @v (e.g. this pg's croppedRect()) at.
    // A crop is stretched to fill the frame (see class Pg, and setZoom), so a crop smaller than the
    // page is magnified: it gets proportionally more pixels, to look as sharp as the whole page
    // does at 1 pixel per point. A crop window larger than the frame (zoomed out, so the page looks
    // smaller than full size) needs fewer: just enough to fill the frame, maxWidth / v.w.
    return Math.max(this.width / v.w, this.height / v.h, Math.min(1, this.score.maxWidth / v.w));
  }

  emSize() {
    // The [width, height] of this pg's element, in em: its croppedRect(), scaled by its zoom (set
    // by the layout) and its stretch (see setZoom). The padding, also set by setZoom, is outside
    // this.
    let k = this.zoom * this.stretch / _pxPerEm_;
    let { w, h } = this.croppedRect();
    return [w * k + "em", h * k + "em"];
  }

  fitWindow() {
    // The crop window (see cropBy) that shows this page just as it's shown uncropped, which depends
    // on the score's Center/Expand setting (see setZoom): with Center, the frame itself (see class
    // Pg) centred on the page; with Expand, the smallest window of the frame's shape that holds the
    // whole page. A new crop starts from this, so the page doesn't jump.
    let { maxWidth: W, maxHeight: H } = this.score, a = W / H;
    let [w, h] = this.score.details?.pgFit != "Expand" ? [W, H] :
      this.width / this.height > a ? [this.width, this.width / a] : [this.height * a, this.height];
    return { x: (this.width - w) / 2, y: (this.height - h) / 2, w, h };
  }

  cropBy(ratio, dx, dy, x, y) {
    // A crop gesture (from class Gestures): pan this pg's content by @dx,@dy client px, then zoom it
    // by @ratio about the client point @x,@y.
    // The crop is a window on the page, in page points, always the shape of the frame (see class
    // Pg), and a layout stretches it to fill the frame (see setZoom). A first crop starts from
    // fitWindow(), so the page doesn't jump. The window's width runs from Pg.cropMin of the page up
    // to Pg.cropMax times the frame, and Pg.clampWindow keeps it in reach: zoomed in, the window
    // stays on the page; zoomed out, the page stays inside the window.
    // A crop that's off is turned back on first, from where it was.
    if (!this.inflated) return;
    this.cropWas ??= [this.crop && { ...this.crop }]; // For page undo: see Score.pgCrop.
    if (!this.crop?.on) this.setCrop({ ...(this.crop ?? this.fitWindow()), on: true });
    // The element shows the crop inside its padding (see setZoom). u is client px per page point,
    // and (px, py) is the page point under @x,@y: the zoom keeps that point under the fingers.
    let { maxWidth: W, maxHeight: H } = this.score, c = this.crop;
    let r = getBox(this.elm), t = r.width / this.elm.offsetWidth;
    let u = this.elm.clientWidth * t / c.w;
    if (!(u > 0)) return; // Not displayed.
    let px = c.x + (x - r.left - this.elm.clientLeft * t) / u, py = c.y + (y - r.top - this.elm.clientTop * t) / u;
    let w = clamp(c.w / ratio, Math.min(this.width, this.height * W / H) * Pg.cropMin, W * Pg.cropMax), h = w * H / W;
    let b = Pg.bounds(this.width, this.height, c.a), at = (p, cp, cw, d, win) => p - (p - cp + d / u) * win / cw;
    this.crop = { ...c, x: Pg.clampWindow(at(px, c.x, c.w, dx, w), w, b.x, b.w), y: Pg.clampWindow(at(py, c.y, c.h, dy, h), h, b.y, b.h), w, h };
    if (w != c.w || h != c.h) {
      this.setZoom(this.zoom);
    }
    else this.applyCrop();
    this.cropPaused();
  }

  cropPaused() {
    // Called as a crop gesture (or the Crop panel's straightening) goes on: once it pauses for
    // 250ms, redraw the crop sharp (until then it's a quick preview: see applyCrop), and apply it to
    // the pages it's meant for (see Score.pgCropped: in Table's Marked view, a whole section).
    (this.cropSettle ??= new Schedule()).run(250, () => { this.renderCrop(); this.score.pgCropped(this); });
  }

  tiltBy(d) {
    // Straighten a scanned page: turn its printed content @d degrees more, clockwise, about the
    // page's centre. The total angle is kept in the crop, as its a, limited to Pg.tiltMax either
    // way. Only the printed content turns: the ink and the crop's window stay where they are. A
    // crop that's off is turned back on, as cropBy does.
    if (!this.inflated || !this.mozPn) return; // Only a pdf page has printed content.
    this.cropWas ??= [this.crop && { ...this.crop }]; // For page undo: see Score.pgCrop.
    let on = this.crop?.on, c = { ...(this.crop ?? this.fitWindow()), on: true };
    let a = Math.round(clamp((c.a ?? 0) + d, -Pg.tiltMax, Pg.tiltMax) * 100) / 100, b = Pg.bounds(this.width, this.height, a);
    // The window stays where it is, but within what the turned page now covers.
    this.crop = { ...c, a, x: Pg.clampWindow(c.x, c.w, b.x, b.w), y: Pg.clampWindow(c.y, c.h, b.y, b.h) };
    if (!on) {
      this.setZoom(this.zoom);
    }
    else this.applyCrop();
    this.cropPaused();
  }

  async turnBy(q) {
    // Turn this page @q quarter turns clockwise: its pdf page (see Pg.viewport), and its ink and
    // crop with it, its width and height swapping on an odd @q (a crop must then be reshaped to
    // the frame: see Score.pgTurn). Its ink's own undo restarts from here.
    q = ((q % 4) + 4) % 4;
    if (!q) return;
    let wasInflated = this.inflated;
    ++this.tempHolds;
    try {
      if (!wasInflated) await this.inflate(false, false);
      if (!this.inflated) return;
      this.canvas.discardActiveObject();
      for (let i = 0; i < q; i++) {
        // A page point (x, y) goes to (height - y, x)
        let H = this.height;
        for (let obj of this.canvas.getObjects()) {
          let c = obj.getCenterPoint();
          obj.rotate((obj.angle + 90) % 360);
          obj.setPositionByOrigin(new fabric.Point(H - c.y, c.x), "center", "center");
          obj.setCoords();
        }
        if (this.crop) this.crop = { ...this.crop, x: H - this.crop.y - this.crop.h, y: this.crop.x, w: this.crop.h, h: this.crop.w };
        [this.width, this.height] = [this.height, this.width];
      }
      if (this.mozPn) this.turn = (this.turn + q) % 4;
      this.undoStack = [this.canvas.toDatalessObject(Pg.customProps)];
    } finally {
      --this.tempHolds;
      if (!wasInflated) this.tempDeflate();
    }
  }

  frameCrop(c) {
    // Crop @c, reshaped to the frame's shape (see cropBy): the smallest window of that shape that
    // holds @c, centred on it, and kept in reach as Pg.clampWindow does
    let { maxWidth: W, maxHeight: H } = this.score, b = Pg.bounds(this.width, this.height, c.a);
    let [w, h] = c.w / c.h > W / H ? [c.w, c.w * H / W] : [c.h * W / H, c.h];
    return { ...c, x: Pg.clampWindow(c.x + (c.w - w) / 2, w, b.x, b.w), y: Pg.clampWindow(c.y + (c.h - h) / 2, h, b.y, b.h), w, h };
  }

  static bounds(width, height, a = 0) {
    // The box, in page points, that holds a @width x @height page once it's turned @a degrees about
    // its centre (see tiltBy). A crop window is kept in reach of this box (see clampWindow).
    let t = a * Math.PI / 180, [c, s] = [Math.abs(Math.cos(t)), Math.abs(Math.sin(t))];
    let [w, h] = [width * c + height * s, width * s + height * c];
    return { x: (width - w) / 2, y: (height - h) / 2, w, h };
  }

  static clampWindow(start, length, pageStart, pageLength) {
    // Where a crop window of @length starts along one axis (x or y): at @start if allowed, else as
    // near to it as it can be. The page covers @pageStart..@pageStart + @pageLength on that axis
    // (see bounds). Whichever of the two is shorter must stay within the other: a zoomed-in window
    // (shorter than the page) stays on the page, and a zoomed-out one (longer than the page) keeps
    // the whole page inside it. The limits are pageStart and the start that lines the window's far
    // end up with the page's; which of them is lower swaps between those cases, hence min and max.
    return clamp(start, Math.min(pageStart, pageStart + pageLength - length), Math.max(pageStart, pageStart + pageLength - length));
  }

  tilted(v, k = 1) {
    // The transform that straightens this pg's pdf: it turns the page by @v's angle @v.a (set by
    // tiltBy; none if it has no angle) about the page's centre. @v is the rect being drawn (e.g. the
    // croppedRect()), and @k the pixels per page point it's drawn at, so the centre is found in that
    // drawing's pixels, from @v's corner. pdf.js applies it after its viewport (see renderPdf).
    let t = (v.a ?? 0) * Math.PI / 180, [c, s] = [Math.cos(t), Math.sin(t)];
    let [cx, cy] = [(this.width / 2 - v.x) * k, (this.height / 2 - v.y) * k];
    return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
  }

  async contentBox() {
    // The part of this pg's pdf page that has printing on it, as [x0, y0, x1, y1] in page points, or
    // null if none (a blank page, or no pdf). It's measured on the page as straightened by its crop
    // (see tiltBy). The page is drawn small (Pg.autoSize px along its longer side), and a row or
    // column counts as printed if it has a few dark pixels (more than a speck of dust), except in the
    // dark bands that scanners leave along a page's edges. A page number, or something like one,
    // standing alone at the top or bottom is left out too.
    if (!this.mozPn || !this.score.mozDoc) return null;
    let mozPg = await this.score.mozDoc.getPage(this.mozPn);
    // Draw the page straightened, as tiltBy turns it, over all of the box the turned page covers
    // (see bounds)
    let a = this.crop?.a ?? 0, B = Pg.bounds(this.width, this.height, a);
    let k = Pg.autoSize / Math.max(B.w, B.h), [w, h] = [Math.ceil(B.w * k), Math.ceil(B.h * k)];
    let canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [w, h];
    try {
      let ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      await mozPg.render({ annotationMode: pdfjsLib.AnnotationMode.DISABLE, canvasContext: ctx,
        viewport: Pg.viewport(mozPg, this.box ?? mozPg.view, { scale: k, offsetX: -B.x * k, offsetY: -B.y * k }, this.turn),
        transform: this.tilted({ x: B.x, y: B.y, a }, k) }).promise;
      let d = ctx.getImageData(0, 0, w, h).data, dark = new Uint8Array(w * h), inked = new Uint8Array(w * h);
      for (let i = 0, p = 0; i < d.length; i += 4, p++) {
        let v = d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11;
        dark[p] = v < 160;
        inked[p] = v < 200; // At this size, a small printed number is mostly grey.
      }
      // The pixels of @on per row and column, within [x0, x1) x [y0, y1)
      let count = (x0, x1, y0, y1, on = dark) => {
        let rows = new Uint32Array(h), cols = new Uint32Array(w);
        for (let y = y0; y < y1; y++) for (let x = x0, p = y * w + x0; x < x1; x++, p++) if (on[p]) { rows[y]++; cols[x]++; }
        return [rows, cols];
      };
      // The range [lo, hi) of @counts, less the lines at either end for which @skip() is true
      let trim = (counts, lo, hi, skip) => {
        while (lo < hi && skip(counts[lo])) lo++;
        while (hi > lo && skip(counts[hi - 1])) hi--;
        return [lo, hi];
      };
      // First the dark bands at the edges, then (counting within them) the blank lines
      let [rows, cols] = count(0, w, 0, h);
      let [x0, x1] = trim(cols, 0, w, (c) => c > h / 2), [y0, y1] = trim(rows, 0, h, (c) => c > w / 2);
      let fit = () => {
        [rows, cols] = count(x0, x1, y0, y1);
        [x0, x1] = trim(cols, x0, x1, (c) => c < Math.max(2, (y1 - y0) * .003));
        [y0, y1] = trim(rows, y0, y1, (c) => c < Math.max(2, (x1 - x0) * .003));
      };
      fit();
      // Then a page number or the like: the top or bottom block of ink, if small and clear of the next
      let blocks = [], least = Math.max(2, (x1 - x0) * .003), inkRows = count(x0, x1, y0, y1, inked)[0];
      for (let y = y0; y < y1; y++) if (inkRows[y] >= least) {
        if (blocks.length && y - blocks.at(-1)[1] <= 2) blocks.at(-1)[1] = y + 1;
        else blocks.push([y, y + 1]);
      }
      let small = (b, next) => {
        if (b[1] - b[0] > h * .025 || Math.max(next[0] - b[1], b[0] - next[1]) < 3) return false;
        let [lo, hi] = trim(count(x0, x1, b[0], b[1], inked)[1], x0, x1, (c) => !c);
        return hi - lo <= (x1 - x0) * .15;
      };
      let n = blocks.length;
      if (blocks.length > 1 && small(blocks[0], blocks[1])) blocks.shift();
      if (blocks.length > 1 && small(blocks.at(-1), blocks.at(-2))) blocks.pop();
      if (blocks.length < n) {
        [y0, y1] = [blocks[0][0], blocks.at(-1)[1]];
        fit();
      }
      return x0 < x1 && y0 < y1 ? [B.x + x0 / k, B.y + y0 / k, B.x + x1 / k, B.y + y1 / k] : null;
    }
    finally { canvas.width = canvas.height = 0; }
  }

  async autoCrop() {
    // The crop (see cropBy) that fits most closely around this pg's printed content (see
    // contentBox), with a small margin (Pg.autoMargin); or null if the page has no printed content
    let b = await this.contentBox();
    if (!b) return null;
    let { maxWidth: W, maxHeight: H } = this.score, m = Pg.autoMargin * Math.max(this.width, this.height);
    let w = clamp(Math.max(b[2] - b[0] + 2 * m, (b[3] - b[1] + 2 * m) * W / H),
      Math.min(this.width, this.height * W / H) * Pg.cropMin, W * Pg.cropMax), h = w * H / W;
    let a = this.crop?.a, B = Pg.bounds(this.width, this.height, a);
    return { on: true, x: Pg.clampWindow((b[0] + b[2] - w) / 2, w, B.x, B.w), y: Pg.clampWindow((b[1] + b[3] - h) / 2, h, B.y, B.h), w, h, ...(a && { a }) };
  }

  setCrop(crop) {
    // Set this pg's crop to @crop (see cropBy) and show it at once, drawn sharp (not as a gesture's
    // quick preview: see applyCrop)
    this.crop = crop;
    this.thumbDirty = true;
    if (!this.inflated) return;
    this.setZoom(this.zoom);
    this.renderCrop();
  }

  static boxOf(json) {
    // The pdf page's own box (see the box field) saved in page @json, or null if there's none or
    // it's invalid
    let b = json?.box;
    return Array.isArray(b) && b.length == 4 && b.every(Number.isFinite) && b[2] > b[0] && b[3] > b[1] ? [...b] : null;
  }

  static viewport(mozPg, box, params, turn = 0) {
    // Like PDF.js's mozPg.getViewport(@params), but of @box, the pdf page's own box (see the box
    // field). Once Podium has saved a crop as the page's CropBox (see toPdfAux), PDF.js's own
    // viewport would show only the crop, and Podium needs the whole page. The page is turned @turn
    // quarter turns more than its pdf says (see turnBy).
    return new (mozPg.getViewport({ scale: 1 }).constructor)(
      { viewBox: box, userUnit: mozPg.userUnit, rotation: (mozPg.rotate + 90 * turn) % 360, ...params });
  }

  static bookmarkOf(json) {
    // The bookmark saved in page @json, or null. PDF attachments are untrusted: red if invalid.
    let bk = json?.bookmark;
    return !bk ? null : typeof bk == "string" && CSS.supports("color", bk) ? bk : "#ff0000";
  }

  static cropOf(json, width, height) {
    // The crop saved in page @json (see toPdfAux), for a @width x @height page; or null if there's
    // none, or if it isn't a valid crop window (see cropBy), since PDF attachments are untrusted.
    let c = json?.crop;
    if (typeof c?.on != "boolean" || ![c.x, c.y, c.w, c.h].every(Number.isFinite) || c.w <= 0 || c.h <= 0) return null;
    if (c.a !== undefined && !(Number.isFinite(c.a) && Math.abs(c.a) <= Pg.tiltMax)) return null;
    // A valid window is in reach as Pg.clampWindow keeps it, and no smaller than cropMin allows.
    // The frame (which sets cropMax) isn't known yet, so only an absurdly large window is rejected.
    let b = Pg.bounds(width, height, c.a), e = 1e-9 * Math.max(width, height);
    let ok = (v, win, lo, size) => win <= size * 1024 &&
      v >= Math.min(lo, lo + size - win) - e && v <= Math.max(lo, lo + size - win) + e;
    let big = (win, size) => win >= size * Pg.cropMin * (1 - 1e-9);
    return ok(c.x, c.w, b.x, b.w) && ok(c.y, c.h, b.y, b.h) && (big(c.w, width) || big(c.h, height)) ?
      { on: c.on, x: c.x, y: c.y, w: c.w, h: c.h, ...(c.a && { a: c.a }) } : null;
  }

  setCropVpt(canvas = this.canvas, v = this.croppedRect()) {
    // Size the fabric canvas to show rect @v (by default, the croppedRect()) at resOf(@v), and
    // point it there. The ink objects stay stored in page points: fabric's viewport transform maps
    // rect @v onto the canvas, so they're drawn in the right place.
    let k = this.resOf(v), [emWidth, emHeight] = this.emSize();
    canvas.setDimensions({ width: Math.round(v.w * k), height: Math.round(v.h * k) });
    canvas.setDimensions({ width: emWidth, height: emHeight }, { cssOnly: true }); // (Pixel size above, css size in em here: see inflateTracked.)
    canvas.setViewportTransform([k, 0, 0, k, -v.x * k, -v.y * k]);
  }

  static same(a, b) {
    // true iff rects @a and @b (crop windows, or croppedRect()s) are the same, and straightened by
    // the same angle (see tiltBy)
    return a.x == b.x && a.y == b.y && a.w == b.w && a.h == b.h && (a.a ?? 0) == (b.a ?? 0);
  }

  renderCrop() {
    // Redraw this pg's ink and pdf sharp at its current crop. (While a crop gesture goes on,
    // applyCrop only moves and scales what's already drawn, which blurs as it zooms in.)
    if (!this.inflated) return;
    if (!this.mozCanvas) { // no pdf drawn (yet: if there's to be one, it will be, cropped)
      this.setCropVpt();
      this.canvas.renderAll();
      return this.applyCrop();
    }
    this.cropRender = (this.cropRender ?? Promise.resolve()).then(() => {
      let r = this.mozCanvas?.crop;
      if (this.inflated && r && (!Pg.same(r, this.croppedRect()) || this.mozCanvas.turn != this.turn)) return this.renderPdf(this.canvas);
    }).catch(err => {
      if (err.name != "AbortError") console.warn(`Failed to render crop of page ${this.mozPn}:`, err);
    });
  }

  applyCrop() {
    // Preview this.crop quickly during a crop gesture, without redrawing. The pdf and the ink were
    // drawn for some earlier crop (the mozCanvas's crop, and fabric's viewport transform), so move
    // and scale those drawings with a css transform to where the new crop puts them, clipped to the
    // pg's frame. If the straightening angle has changed, the pdf's drawing is turned too, about the
    // page's centre; the ink is never straightened. renderCrop redraws it all sharp afterwards.
    let c = this.croppedRect(), v = this.canvas.viewportTransform;
    let css = (r) => {
      if (!r || Pg.same(r, c)) return "";
      let t = `translate(${100 * (r.x - c.x) / c.w}%,${100 * (r.y - c.y) / c.h}%) scale(${r.w / c.w},${r.h / c.h})`;
      let d = (c.a ?? 0) - (r.a ?? 0), [x, y] = [100 * (this.width / 2 - r.x) / r.w, 100 * (this.height / 2 - r.y) / r.h];
      return d ? t + ` translate(${x}%,${y}%) rotate(${d}deg) translate(${-x}%,${-y}%)` : t;
    };
    let moz = css(this.mozCanvas?.crop);
    let ink = css({ x: -v[4] / v[0], y: -v[5] / v[0], w: this.canvas.getWidth() / v[0], h: this.canvas.getHeight() / v[0], a: c.a });
    this.elm.style.overflow = this.crop?.on || moz || ink ? "hidden" : "";
    this.elm.style.background = this.crop?.on || moz || ink ? Pg.paddingColor : ""; // Around the page, show the padding color, not the layout's background.
    // A transform puts the mozCanvas, last in the dom, above fabric's canvases: keep it below.
    this.canvas.lowerCanvasEl.style.zIndex = this.canvas.upperCanvasEl.style.zIndex = moz ? 1 : "";
    for (let [el, transform] of [[this.mozCanvas, moz], [this.canvas.lowerCanvasEl, ink], [this.canvas.upperCanvasEl, ink]]) {
      if (!el) continue;
      el.style.transformOrigin = "0 0";
      el.style.transform = transform;
    }
  }

  toJson() {
    // @return string, the JSON representation of the fabricjs canvas encapsulation.
    if (!this.inflated) return null; // only call this on inflated pg's
    let oldPrecision = fabric.Object.NUM_FRACTION_DIGITS;
    fabric.Object.NUM_FRACTION_DIGITS = 2;
    let json = this.serialize(() => this.canvas.toJSON(Pg.customProps));
    fabric.Object.NUM_FRACTION_DIGITS = oldPrecision;
    return json;
  }

  serialize(toObject) {
    // Run a fabric serializer with layer ink backed out of the objects. obj.opacity
    // carries the ink level of the object's layer (see applyLayers): derived state
    // that belongs to the layer table, not to the object. Serializing it would
    // double-apply it on the next load, and would strand every annotation dimmed if the
    // table were ever lost, with no way back. So the stored form is always the
    // annotation's own intrinsic ink.
    // A flattened annotation's opacity is the exception: it's its own, fixed when it was
    // flattened (see flattenObjects), so it's kept.
    let objs = this.canvas.getObjects();
    let saved = objs.map((obj) => obj.opacity);
    for (let obj of objs) if (!obj.flatten) obj.opacity = 1;
    try {
      return toObject();
    } finally {
      objs.forEach((obj, i) => (obj.opacity = saved[i]));
    }
  }

  async undo( ) {
    // pop an entry from the undo stack, resetting pg's state
    this.score.setDirty(true);
    let stack = this.undoStack;
    if (stack.length > 1) {
      this.suppressStateChange = true;
      stack.pop();
      let canvas = this.canvas;
      // A tap on the page runs undo inside fabric's own mouse-down handling (see the
      // "mouse:down:before" listener in inflateTracked), after fabric has cached the tapped
      // object as canvas._target, which it then goes on to select. loadFromJSON removes that
      // object, and selecting it leaves an orphan active object that crashes rendering. So
      // forget fabric's references to removed objects: in the loadFromJSON callback (which,
      // for plain paths, runs synchronously, i.e. before fabric reads _target), and again
      // after it, in case the load completed only after the mouse-down.
      let forgetRemoved = () => {
        let gone = (obj) => obj && !canvas.contains(obj);
        if (gone(canvas._target)) canvas._target = null;
        if (gone(canvas._hoveredTarget)) canvas._hoveredTarget = null;
        if (gone(canvas._currentTransform?.target)) canvas._currentTransform = null;
        if (gone(canvas._activeObject)) canvas.discardActiveObject();
      };
      await new Promise((resolve, reject) => canvas.loadFromJSON(stack[stack.length - 1], () => {
        forgetRemoved();
        resolve();
      }));
      forgetRemoved();
      Pg.applyFlatten(this.canvas);
      this.applyLayers(); // snapshots store intrinsic ink: re-dim/re-lock per layer
      this.canvas.requestRenderAll();
      this.suppressStateChange = false; 
    } 
    // If there's nothing left to undo in any pg, disable ink/undo
    for(let pg of this.score.pgs) {
      if(pg.undoStack?.length > 1)
        return;
    }
    delay(2, () => {
      // disable ink/undo after a delay...without the delay, we'll end up
      // executing an onDown on the page
      _menu_.enableCells("ink/undo", false);
      _menu_.activateCell(null);
    });
  }

  flattenObjects() {
    // Mark every annotation on this page "flattened": read-only in the editor,
    // and — at save time — baked into the page as ordinary PDF content rather
    // than an editable stamp annotation (see toPdf / objToPdf). The objects stay
    // on the canvas, visually unchanged; they're just frozen. Cannot be undone.
    // Flattened annotations are page content, so they leave the layers (see freeze).
    // Each one keeps its layer's ink as its own opacity, from here on fixed: the save
    // multiplies it into the annotation's own alpha, as it does a layer's ink for any
    // other annotation (see toPdf), so the page looks the same just after flattening
    // as just before.
    if (!this.canvas) return; // page not inflated (e.g. flatten fired during a layout transition)
    for (let obj of this.canvas.getObjects()) {
      if (obj.flatten) continue; // flattened before: already out of the layers
      obj.opacity = this.score.layerInk(obj.layerId);
      Pg.freeze(obj);
    }
    this.applyLayers(); // flattened annotations go to the bottom of the page (see sortLayers)
    // The layers' counts of annotations have dropped (see layerCounts): tell the
    // Layers panel, if it's showing, so it shows the new counts at once.
    this.score.inkChanged();
    this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();
    this.score.setDirty(true);
  }

  static freeze(obj) {
    // Make a fabric object genuinely non-interactive, permanently: "flatten" is
    // never taken back off (unlike a layer lock, see setLocked).
    // A flattened annotation is page content that the next save writes into the pdf page
    // (see toPdf), not an annotation, so it belongs to no layer: its tag is dropped,
    // and applyLayers, sortLayers and the layer edits all pass it by. Its opacity is
    // its own from then on, not derived from a layer (see flattenObjects, serialize).
    obj.flatten = true;
    delete obj.layerId;
    Pg.setLocked(obj, true);
  }

  static setLocked(obj, locked) {
    // The reversible half of freeze(): lock or unlock a fabric object without
    // touching its "flatten" flag. Layers use this to keep everything but the top
    // layer read-only. evented:false keeps an object out of hit-testing, but
    // Podium can still force-select via setActiveObject (e.g. the edit tool's
    // "select last object" fallback), so we also strip controls and lock every
    // transform — a locked object can't be moved, scaled, rotated or text-edited
    // even if something makes it the active object.
    obj.selectable = !locked;
    obj.evented = !locked;
    obj.hasControls = !locked;
    obj.hasBorders = !locked;
    obj.lockMovementX = locked;
    obj.lockMovementY = locked;
    obj.lockScalingX = locked;
    obj.lockScalingY = locked;
    obj.lockRotation = locked;
    obj.lockSkewingX = locked;
    obj.lockSkewingY = locked;
    obj.editable = !locked; // textbox: block enterEditing
  }

  static bakeInk(obj, factor) {
    // Fold a factor into an annotation's OWN strength, permanently. An annotation's
    // strength lives in its colour strings, or for an image in its pixels (obj.opacity
    // carries the layer's level and is derived state — see serialize), so this is the
    // only place an annotation's own ink can be changed. Used by mergeLayer to carry a
    // layer's ink down with its annotations. Gradients and patterns aren't colour
    // strings: nothing to scale.
    if (obj.type == "image") {
      // An image has no colour string to scale, so redraw it at the reduced strength,
      // into a canvas that becomes its picture (and is saved as its picture: see getSrc).
      let picture = obj.getElement();
      let canvas = document.createElement("canvas");
      canvas.width = picture.naturalWidth || picture.width;
      canvas.height = picture.naturalHeight || picture.height;
      let ctx = canvas.getContext("2d");
      ctx.globalAlpha = clamp(factor, 0, 1);
      ctx.drawImage(picture, 0, 0);
      obj.setElement(canvas);
      return;
    }
    for (let key of ["fill", "stroke"]) {
      if (typeof obj[key] != "string" || !obj[key]) continue;
      let color = new fabric.Color(obj[key]);
      obj[key] = color.setAlpha(clamp(color.getAlpha() * factor, 0, 1)).toRgba();
    }
    // A group (a rastrum's staff lines, say) is drawn from its members, not from its own
    // colours, so each member is dimmed too.
    for (let member of obj._objects ?? []) Pg.bakeInk(member, factor);
    obj.dirty = true; // Redraw it, rather than show a cached picture at the old strength.
  }

  static editableObjects(canvas) {
    // The annotations on @canvas that the user can select and edit, in drawing order.
    // Flattened annotations (see freeze) and annotations on any layer below the top one
    // (see applyLayers) are locked, and a lock means selectable is false. Everything that
    // picks an annotation for the user (Edit's "most recent", the edit pad's previous and
    // next, Cut's "select the next one") must choose from these.
    return canvas.getObjects().filter((obj) => obj.selectable && !obj.flatten);
  }

  applyLayers(canvas = this.canvas) {
    // Apply the score's layer table to this page: dim every object to its layer's
    // ink level, and lock every layer but the top one — the only editable one, so
    // that new ink can never land under existing ink. Untagged objects are
    // migrated onto the base layer here (this does not dirty the score: the tag
    // becomes persistent on the next save like any other edit).
    // Cheap enough to re-run over the whole page whenever anything changes.
    if (!canvas?.getObjects) return; // not inflated, or still a deferred placeholder
    let topId = this.score.activeLayerId;
    // Ink from a score that predates layers carries no tag: it belongs to the
    // bottom layer of whatever score it is now part of. (No table at all — a
    // score that isn't the active one, e.g. the paste buffer's — leaves it
    // untagged, and layerInk/sortLayers treat it as full ink on top.)
    let bottomId = this.score.layers[0]?.id;
    let known = new Set(this.score.layers.map((layer) => layer.id));
    for (let obj of canvas.getObjects()) {
      // A flattened annotation belongs to no layer (see freeze): its opacity is its own,
      // fixed when it was flattened, and no layer's ink changes it.
      if (obj.flatten) continue;
      obj.layerId ??= bottomId;
      // An annotation on a layer the table no longer has (undo or page Undo bringing back
      // ink from a layer since deleted or merged, say) joins the top layer: visible and
      // editable, so the user can see it and delete it again, rather than locked on a
      // layer no row in the Layers panel can reach. Incoming pages' layers are already in
      // the table by now (see mergeLayers), so this never catches an import.
      if (known.size && !known.has(obj.layerId)) obj.layerId = topId;
      obj.opacity = this.score.layerInk(obj.layerId);
      // "flatten" wins: a flattened annotation stays frozen whatever layer it sat on.
      if (!obj.flatten) Pg.setLocked(obj, topId != null && obj.layerId != topId);
    }
    this.sortLayers(canvas);
  }

  sortLayers(canvas = this.canvas) {
    // Sort the canvas into contiguous per-layer blocks, in table order, so that
    // draw order on screen matches the pile in the panel. Fabric keeps one flat
    // array per canvas, so a layer is only a layer as long as its objects stay
    // together and in the right block.
    // The sort is stable (ties broken by current index), which is what keeps
    // annotations within one layer in the order they were drawn. Objects on a layer the
    // table doesn't know about sort to the top, matching layerInk's treatment of
    // them as fully visible - better a stranger on top than silently buried.
    // Flattened annotations (see freeze) sort below every layer: they're the page's own
    // content, under all its annotations, just as they will be once saved.
    if (!canvas?.getObjects) return;
    let order = new Map(this.score.layers.map((l, i) => [l.id, i]));
    let rank = (obj) => obj.flatten ? -1 : order.get(obj.layerId) ?? order.size;
    let objs = canvas._objects;
    let sorted = objs
      .map((obj, i) => ({ obj, i }))
      .sort((a, b) => rank(a.obj) - rank(b.obj) || a.i - b.i)
      .map((e) => e.obj);
    if (sorted.some((obj, i) => obj !== objs[i])) canvas._objects = sorted;
  }

  static applyFlatten(canvas) {
    // Re-freeze flattened objects after a loadFromJSON: only the "flatten" flag
    // is serialized, not the selectable/evented/lock* side effects.
    for (let obj of canvas.getObjects()) if (obj.flatten) Pg.freeze(obj);
  }

  tiltPdf(pLibPg) {
    // For printing a straightened page: turn @pLibPg's printed content by this pg's crop angle (see
    // tiltBy), about the page's centre, as Podium shows it. The ink, drawn onto the page after this,
    // isn't turned: it's already where it was drawn. A save never does this: the angle is kept in
    // Podium's attachment instead, and the pdf's content stays as it was.
    let [x0, y0, x1, y1] = this.box ?? [0, 0, this.width, this.height], [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
    let t = -this.crop.a * Math.PI / 180, [c, s] = [Math.cos(t), Math.sin(t)]; // Pdf space is y-up, so clockwise is negative.
    let stream = (...ops) => pLibPg.doc.context.register(pLibPg.createContentStream(...ops));
    pLibPg.node.normalize();
    pLibPg.node.wrapContentStreams(
      stream(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy)),
      stream(PDFLib.popGraphicsState()));
  }

  async toPdf(ink, pLibPg, crop = true) {
    // Incorporate all fabricjs objects on this pg's fabricjs canvas into the given PDFLib page.
    // @ink determines "how" the objects will be incorprated, see objToPdf below for details.
    // @pLibPg the PDFLib page that will be modified.
    // @crop if false, the page is written uncropped, as if this pg had no crop (see toPdfAux). If
    //   "print", its CropBox is the crop's whole window, even where a zoomed-out window reaches
    //   past the page's edges (ink may be drawn there), rather than just the part on the page.
    // @return the json-serializion of the fabricjs canvas.
    let wasInflated = this.inflated;
    ++this.tempHolds;
    try {
      if (!wasInflated) await this.inflate(false, false); // temporarily re-inflate, but skip unnecessary rendering
      return await this.toPdfAux(ink, pLibPg, crop);
    } finally {
      // deflate in a finally so a failed save can't leak an inflated pg
      --this.tempHolds;
      if (!wasInflated) this.tempDeflate();
    }
  }

  async toPdfAux(ink, pLibPg, crop) {
    // toPdf's body: requires this pg to be inflated.

    let toPDFColor = (fabricColor) => {
      // PDFLib doesn't have rgba: instead, it uses rgb  and a
      // separate vor opacity. Here, we convert "rgba(0,127.5,255,xxx)" -> "rgb(0,.5,1)"
      let c = new fabric.Color(fabricColor).toRgba().split("(")[1].split(")")[0].split(",");
      return PDFLib.rgb(c[0] / 255, c[1] / 255, c[2] / 255);
    };

    let toPDFOpacity = (fabricColor) => {
      // return alpha component from "rgba(0,127.5,255,.612), or 1 if not available
      let rgba = new fabric.Color(fabricColor).toRgba();
      if (rgba.startsWith("rgb(")) return 1;
      let c = rgba.split("(")[1].split(")")[0].split(",");
      return parseFloat(c[3]);
    };

    let PDFName = PDFLib.PDFName;
    let context = pLibPg.doc.context;

    // The fabricjs canvas lives in "display space": the page as PDF.js
    // displays it, i.e. the cropBox with page /Rotate applied and the origin
    // at the displayed page's lower-left corner. PDFLib draws in raw,
    // unrotated page user space, so build the display-to-page mapping that
    // objToPdf will apply (an identity mapping for the typical unrotated,
    // zero-origin page).
    // Quarter turns not yet saved (see turnBy): add them to the page's /Rotate, s.t. the saved page
    // shows turned, as it's displayed. The ink is already in the turned page's coordinates, and the
    // mapping below is built from the new /Rotate, so it lands where it was drawn. (Only a pg with a
    // pdf page has turns to save: turning one without, e.g. a New page's, just swaps its size.)
    if (this.mozPn && this.turn) pLibPg.setRotation(PDFLib.degrees((pLibPg.getRotation().angle + 90 * this.turn) % 360));
    // A crop is saved as the page's CropBox (below), so first put back the page's own box
    // (a CropBox from an earlier save), which is the display space the ink is placed in.
    let [x0, y0, x1, y1] = this.box ?? [0, 0, this.width, this.height];
    pLibPg.setCropBox(x0, y0, x1 - x0, y1 - y0);
    let rot = ((pLibPg.getRotation().angle % 360) + 360) % 360;
    let box = pLibPg.getCropBox();
    let xform = {
      width: rot % 180 == 90 ? box.height : box.width, // display-space dims
      height: rot % 180 == 90 ? box.width : box.height,
      rect: [box.x, box.y, box.x + box.width, box.y + box.height],
      matrix: rot == 90 ? [0, 1, -1, 0, box.x + box.width, box.y]
        : rot == 180 ? [-1, 0, 0, -1, box.x + box.width, box.y + box.height]
        : rot == 270 ? [0, -1, 1, 0, box.x, box.y + box.height]
        : [1, 0, 0, 1, box.x, box.y],
      identity: rot == 0 && box.x == 0 && box.y == 0,
    };
    // Straightening (see tiltBy) turns how a page's printed content is shown, not the pdf, and the
    // ink was drawn over the turned content. Printed with its crop on, the content is turned in the
    // pdf too (see tiltPdf), so the ink goes on as drawn. Otherwise, in a save or a print of the
    // whole page, the content stays unturned, so the ink is turned back by the same angle, about
    // the page's centre, to land on the music it was drawn on.
    if (this.mozPn && this.crop?.a && !(crop == "print" && this.crop.on)) {
      let t = this.crop.a * Math.PI / 180, [c, s] = [Math.cos(t), Math.sin(t)], [cx, cy] = [xform.width / 2, xform.height / 2]; // Y-up, so anticlockwise is positive.
      xform.matrix = fabric.util.multiplyTransformMatrices(xform.matrix, [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy]);
      xform.identity = false;
      // A stamp's Rect is also all that the turned ink covers: a viewer fits a stamp's appearance
      // to its Rect.
      let [ma, mb, mc, md, me, mf] = xform.matrix, ps = [[0, 0], [xform.width, 0], [0, xform.height], [xform.width, xform.height]].map(([x, y]) => [ma * x + mc * y + me, mb * x + md * y + mf]);
      xform.rect = [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))];
    }
    let pageHeight = xform.height;

    // Delete the Stamp annotations that earlier saves made of this page's ink, together with their
    // appearance streams (which would otherwise linger as orphans): this save writes the ink again,
    // from the fabric canvas. Every other annotation is kept, including other apps' stamps (an
    // "Approved" stamp, say): PODIUM doesn't show annotations (see renderPdf), but other readers
    // do. PODIUM's own stamps are the ones named "podium-<n>" (see objToPdf). A PODIUM older than
    // that naming left its stamps unnamed, so on a page it saved (legacyStamps), every unnamed
    // stamp is taken to be PODIUM's. That happens once: this save names the stamps it writes, and
    // marks the page's json to say so.
    let annots = pLibPg.node.Annots();
    if (annots) {
      for (let i = annots.size() - 1; i >= 0; i--) {
        let ref = annots.get(i);
        let annot = context.lookup(ref);
        let nm = annot?.lookup?.(PDFName.of("NM"));
        let named = nm instanceof PDFLib.PDFString || nm instanceof PDFLib.PDFHexString ? nm.decodeText() : null;
        let podiums = named ? named.startsWith("podium-") : this.legacyStamps;
        if (annot?.get?.(PDFName.of("Subtype")) === PDFName.of("Stamp") && podiums) {
          let apN = annot.lookup(PDFName.of("AP"))?.get?.(PDFName.of("N"));
          if (apN instanceof PDFLib.PDFRef) context.delete(apN);
          if (ref instanceof PDFLib.PDFRef) context.delete(ref);
          annots.remove(i);
        }
      }
    }

    // The ink level of the layer the object being processed belongs to, in [0,1].
    // Set per top-level object below; group children inherit it, since a group
    // belongs to one layer (only the top layer is selectable, so a group can't be
    // built across layers). Multiplied into every alpha written to the pdf.
    let layerAlpha = 1;

    // Nested function that converts a fabric object to a PDFLib object, with help of this.objToPdf(...)
    let processObj = async(obj, absoluteTransform = null) => {

      if(absoluteTransform) {
        obj = fabric.util.object.clone(obj);
        obj.group = null; // transform is absolute: calcTransformMatrix must not re-apply the group's
        obj.set({
          left: absoluteTransform.left,
          top: absoluteTransform.top,
          scaleX : absoluteTransform.scaleX,
          scaleY: absoluteTransform.scaleY,
          angle: absoluteTransform.angle,
          skewX: absoluteTransform.skewX ?? 0,
          skewY: absoluteTransform.skewY ?? 0,
          flatten: absoluteTransform.flatten });
      }

      switch (obj.type) {

        case "text":
        case "textbox": {
          // find the pdf font name from object's fontFamily, fontStyle, and fontWeight values
          let pdfFontName = fontUnmap[`${obj.fontFamily}/${obj.fontStyle}/${obj.fontWeight}`];
          if (!pdfFontName) pdfFontName = "Times-Roman";
          let pdfFont = this.score.embeddedFonts[pdfFontName];
          if (!pdfFont) {
            let fontData = window.fontData[pdfFontName];
            if (typeof fontData == 'function') fontData = fontData();
            pdfFont = await pLibPg.doc.embedFont(fontData ?? pdfFontName);
            this.score.embeddedFonts[pdfFontName] = pdfFont;
          }
          // For PDFLib, y: locates baseline of first (or only) line of text, but fabric's y
          // is position of the bounding box.  We don't have metrics to know where the baseline
          // is in relation to this bounding box, but emperically, it is about 0.9 * the fontSize.
          let drop = obj.fontSize * 0.9 * obj.scaleY;
          let angle = (obj.angle / 360) * (Math.PI * 2);
          let pp = rotatePoint(obj.left, obj.top + drop, obj.left, obj.top, angle);
          // Pass fabric's already-wrapped lines instead of letting pdf-lib wrap
          // via maxWidth: pdf-lib measures with the embedded font, which won't
          // match the canvas font, so its wrap points would differ from screen.
          let text = obj.textLines ? obj.textLines.join("\n") : obj.text;
          await this.objToPdf(obj, ink, pLibPg, pLibPg.drawText, [
            text,
            {
              x: pp.x,
              y: pageHeight - pp.y,
              font: pdfFont,
              rotate: PDFLib.degrees(360 - obj.angle),
              size: obj.fontSize * obj.scaleY,
              color: toPDFColor(obj.fill),
              opacity: toPDFOpacity(obj.fill) * layerAlpha,
              // fabric renders line spacing as lineHeight * fontSize * _fontSizeMult
              lineHeight: obj.lineHeight * obj.fontSize * (fabric.Text.prototype._fontSizeMult || 1.13) * obj.scaleY,
            },
          ], xform);
          break;
        }

        case "path": {
          if (!obj.path || obj.path.length == 0) {
            // Don't log obj itself: the console would keep it, and with it its whole score, from
            // being garbage-collected.
            console.warn("Path object has empty path, skipping");
            break;
          }
          // Create an svg-style path string. Path points are stored in path
          // space, offset from the object's center by pathOffset: mapping each
          // point through the object's full transform matrix accounts for
          // position, scale, rotation and skew, as well as the strokeWidth/2
          // bounding-box padding that fabric builds into obj.left/obj.top.
          let matrix = obj.calcTransformMatrix();
          let po = obj.pathOffset || { x: 0, y: 0 };
          let pathStr = "";
          let last, start; // the current point, and the current subpath's start
          obj.path.forEach((pathlet) => {
            // each "pathlet" will have an operator (M, L, C, Q, or Z) followed by
            // pairs of x,y coordinates
            let op = pathlet[0], pts = [];
            for (let i = 1; i < pathlet.length; )
              pts.push(fabric.util.transformPoint({ x: pathlet[i++] - po.x, y: pathlet[i++] - po.y }, matrix));
            if (op == "Q") {
              // pdf-lib writes an svg Q as pdf's "v" operator, which is a different curve
              // (it bulges 4/9 of the way to the control point, not 1/2, skewed toward its
              // end): hand it the exact cubic equivalent instead
              let [c, end] = pts;
              let toward = (p, f) => ({ x: p.x + (c.x - p.x) * f, y: p.y + (c.y - p.y) * f });
              op = "C";
              pts = [toward(last, 2 / 3), toward(end, 2 / 3), end];
            }
            // toFixed: tiny float artifacts would serialize in scientific
            // notation, which the svg path parser rejects
            pathStr += op + pts.map((p) => " " + p.x.toFixed(2) + " " + p.y.toFixed(2)).join("") + " ";
            if (op == "M") start = pts[0];
            last = op == "Z" ? start : pts[pts.length - 1];
          });

          // we do fill or stroke, but not both
          if(obj.fill) {
          await this.objToPdf(obj, ink, pLibPg, pLibPg.drawSvgPath, [
            pathStr,
            { y: pageHeight,
              color: toPDFColor(obj.fill),
              opacity: toPDFOpacity(obj.fill) * layerAlpha,
            },
           ], xform);
          }
          else await this.objToPdf(obj, ink, pLibPg, pLibPg.drawSvgPath, [
            pathStr,
            { y: pageHeight,
              // pdf line width is isotropic: approximate non-uniform scale with the mean
              borderWidth: obj.strokeWidth * (Math.abs(obj.scaleX) + Math.abs(obj.scaleY)) / 2,
              borderColor: toPDFColor(obj.stroke),
              borderOpacity: toPDFOpacity(obj.stroke) * layerAlpha,
              borderLineCap: PDFLib.LineCapStyle.Round,
            },
          ], xform);
          break;
        }

        case "image": {
          // the fabricjs image's source must be a dataURL starting with
          // "data:image/jpeg;" or "data:image/png;". Objects restored from json
          // carry it as a src property; freshly-pasted images only have it on
          // their backing element, via getSrc().
          // Decode via atob rather than fetch(): iOS Safari has issues fetching large data URLs.
          let src = obj.src ?? (obj.getSrc && obj.getSrc());
          let binary = atob(src.split(",")[1]);
          let bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          let image = src.startsWith("data:image/jpeg;") ? await pLibPg.doc.embedJpg(bytes) :
              src.startsWith("data:image/png;") ? await pLibPg.doc.embedPng(bytes): null;
          if(!image) throw new Error("Unknown image type in data url:" + src.substring(20) + "...");
          // pdf-lib rotates the drawn image about its lower-left corner, so place
          // that corner where fabric puts it: the object-space bottom-left corner
          // mapped through the object's full transform.
          let bl = fabric.util.transformPoint({ x: -obj.width / 2, y: obj.height / 2 }, obj.calcTransformMatrix());
          await this.objToPdf(obj, ink, pLibPg, pLibPg.drawImage, [
            image,
            { x: bl.x,
              y: pageHeight - bl.y,
              rotate: PDFLib.degrees(360 - obj.angle),
              height: obj.height * obj.scaleY,
              width: obj.width * obj.scaleX,
              opacity: layerAlpha, // an image carries no alpha of its own to multiply
            },
          ], xform);
          break;
        }
 
        case "group": {
          let groupMatrix = obj.calcOwnMatrix();

          for (let groupObj of obj._objects) {
            if (groupObj.type === 'group') {
              // Nested group: apply parent transformation, then recurse
                let clonedGroup = fabric.util.object.clone(groupObj);
                fabric.util.addTransformToObject(clonedGroup, groupMatrix);
                clonedGroup.flatten = obj.flatten;
                await processObj(clonedGroup, null);
            } else {
              // Not a group: get absolute coordinates and app get absolute coordinates
              let tmpObj = fabric.util.object.clone(groupObj);
              fabric.util.addTransformToObject(tmpObj, groupMatrix);
              await processObj(groupObj, {
                  left: tmpObj.left,
                  top: tmpObj.top,
                  scaleX: tmpObj.scaleX,
                  scaleY: tmpObj.scaleY,
                  angle: tmpObj.angle,
                  skewX: tmpObj.skewX,
                  skewY: tmpObj.skewY,
                  flatten: obj.flatten,
              });
            }
          }
          break;
        }

        default: {
          console.warn("Unsupported fabric obj:", obj.type);
        }

      } // switch
    }; // processObj

    // Discard active object, if any: they don't print correctly if rotated.
    // Note: groups do work, but there are unresolved bugs with rotated
    // nested groups.
    this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();

    // WYSIWYG: an annotation on a layer showing no ink is not written to the pdf at all.
    // Flattened annotations are the exception - they are page content rather than
    // annotations, and belong to no layer (see Pg.freeze), so they always bake, at
    // the opacity they kept when they were flattened (see flattenObjects).
    let skipped = (obj) => this.score.layerInk(obj.layerId) == 0 && !obj.flatten;

     // Process all top-level objects
    for (let obj of this.canvas.getObjects()) {
      if (skipped(obj)) continue;
      layerAlpha = obj.flatten ? obj.opacity : this.score.layerInk(obj.layerId);
      await processObj(obj);
    }

    if (crop && this.crop?.on) {
      // Save the crop as the page's CropBox, so other pdf readers show the same part of the page.
      // The crop's window (see cropBy) is in page points with y down, and when zoomed out it can
      // reach past the page's edges. For a print it's kept whole, so a zoomed-out crop's margins
      // print, with any ink drawn there; for a save it's clipped to the page. Then it's scaled by k
      // (1, except for a pdf page with a /UserUnit), flipped to the pdf's y-up coordinates, and its
      // corners mapped through xform.matrix into the page's own coordinates, rotation included.
      let k = xform.width / this.width, { x, y, w, h } = this.crop;
      if (crop != "print") [x, y, w, h] = [Math.max(0, x), Math.max(0, y), Math.min(this.width, x + w) - Math.max(0, x), Math.min(this.height, y + h) - Math.max(0, y)];
      [w, h] = [w * k, h * k];
      let [l, b] = [x * k, xform.height - y * k - h];
      let [ma, mb, mc, md, me, mf] = xform.matrix;
      let [[px0, py0], [px1, py1]] = [[l, b], [l + w, b + h]].map(([dx, dy]) => [ma * dx + mc * dy + me, mb * dx + md * dy + mf]);
      pLibPg.setCropBox(Math.min(px0, px1), Math.min(py0, py1), Math.abs(px1 - px0), Math.abs(py1 - py0));
    }

    let json = this.toJson();
    // Objects baked into the page content must not also be saved as fabric json,
    // or they'd reappear as editable duplicates on reopen. With ink == "pdf"
    // every object was painted in; otherwise only the flattened ones were.
    // An annotation that was SKIPPED above was painted nowhere, so it has to stay in the
    // json whatever the mode - otherwise saving with ink == "pdf" would silently
    // destroy every hidden layer.
    json.objects = json.objects.filter((obj) => skipped(obj) || !(ink == "pdf" || obj.flatten));
    delete json.background; // A New pg's color is now painted into its pdf page (see Score.toPdfAux).
    json.bookmark = this.bookmark;
    json.crop = this.crop;
    json.marked = true; // This page's stamps are named as PODIUM's (see legacyStamps).
    if (this.crop?.on) json.box = [x0, y0, x1, y1]; // Otherwise the CropBox is the page's box.
    return json;
  }

  async objToPdf(obj, ink, pLibPg, func, funcArgs, xform) {
    // Helper function for creates and adds a pdf object to pLibPg,
    // where that  object is fabricated from the given fabricjs obj.
    //
    // @obj  fabricjs object
    // @ink  "none", "pdf", or "stamp"
    //   when ink == "none", nothing is added (used to copy a page verbatim)
    //   when ink == "pdf", the object is painted into pLibPg as page content
    //   when ink == "stamp", a flattened object (see flattenObjects) is likewise
    //     baked into the page content; every other object is drawn on a
    //     "temporary" page and copied into pLibPg as an editable stamp annotation
    // @pLibPg pdf-lib page to add annotation to
    // @func pdf-lib member function to draw the annotation (drawCircle, drawRect, etc...
    // @funcArgs ... array of arguments to func
    // @xform display-space-to-page-space mapping, see toPdfAux
    let pLibDoc = pLibPg.doc;
    let context = pLibDoc.context;
    let PDFName = PDFLib.PDFName;
    if (ink == "none") return;
    if (ink == "pdf" || obj.flatten) {
      // bake directly onto the page content, mapping display space to page space
      if (xform.identity) func.apply(pLibPg, funcArgs);
      else {
        pLibPg.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(...xform.matrix));
        func.apply(pLibPg, funcArgs);
        pLibPg.pushOperators(PDFLib.popGraphicsState());
      }
      return;
    }
    // Add object as a Stamp annotation:
    // - first, create a tmpPage (in display space) and apply func to it.
    // - "re-forge" tmpPage's content into a stamp annotation
    //   whose appearance stream is an XObject Form made from
    //   tmpPage's content.
    // - Add the XObject pLibPg
    // - remove tmpPage from the document
    let tmpPage = pLibDoc.addPage([xform.width, xform.height]);
    try {
      func.apply(tmpPage, funcArgs);
      let content = tmpPage.contentStream.clone();
      // Its name, NM, marks it as one of PODIUM's, so that the next save replaces it, and only
      // PODIUM's (see toPdfAux). A page's annotation names must differ: xform is this page's, for
      // this save, so it counts them.
      xform.stamps = (xform.stamps ?? 0) + 1;
      let stamp = new PDFLib.PDFAnnotation(
        context.obj({
          Type: "Annot",
          Subtype: "Stamp",
          Rect: xform.rect,
          F: 4, // print flag: without it most viewers display but won't print the annotation
          NM: PDFLib.PDFString.of(`podium-${xform.stamps}`),
        })
      );
      content.dict.context = context;
      content.dict.set(PDFName.of("Type"), PDFName.of("XObject"));
      content.dict.set(PDFName.of("Subtype"), PDFName.of("Form"));
      content.dict.set(PDFName.of("BBox"), context.obj([0, 0, xform.width, xform.height]));
      if (!xform.identity) content.dict.set(PDFName.of("Matrix"), context.obj(xform.matrix));
      content.dict.set(PDFName.of("Resources"), tmpPage.node.dict.get(PDFName.of("Resources")));
      stamp.setNormalAppearance(context.register(content));
      let stampRef = context.register(stamp.dict); // indirect, as the spec expects
      if (pLibPg.node.has(PDFName.Annots) && pLibPg.node.Annots()) pLibPg.node.Annots().push(stampRef);
      else pLibPg.node.set(PDFName.Annots, context.obj([stampRef]));
    } finally {
      // Drop tmpPage, then delete its now-orphaned page node and original
      // content stream from the context: pdf-lib serializes every registered
      // object, reachable or not, so leaving them in would bloat the file.
      pLibDoc.removePage(pLibDoc.getPageCount() - 1);
      if (tmpPage.contentStreamRef) context.delete(tmpPage.contentStreamRef);
      context.delete(tmpPage.ref);
    }
  }
}

/**
class Score
  Class that represents a pdf file, with functionality to load/save
  pdf from binary data.

  It maintains an array of Pg instances, and manages when they are
  inflated/deflated in order to keep memory usage to a minimum.  Pgs
  are inflated and marked as inUse == true when they are displayed
  on-screen, and marked inUse == false when not.  Up to MAX_INFLATED
  most-recently-inflated unused pgs are left inflated, under the
  assumption that they they are likely to be need inflation soon.
   
  It manages serializing/deserializing binary pdf data of each pg,
  including a pdf attachment containing json serialization of each
  pg's fabricjs objects, if any, together with other metadata
  describing the score.

  It provides static methods for creating new "empty" scores, and for
  manages a most-recently-used list of score file references that is
  stored in browser-local storage.

  Scores can use a lot of memory, so only one is active: Score.activeScore, or
  window._score_. Activating a score disposes the one that was active. Others exist
  only alongside it: a score being opened, or a merge's result, until it's activated;
  and the shared buffer's score (see sharedBuffer.js), the pages copied for Import,
  which is never displayed and is kept while it has pages.
**/


class Score {
  static activeScore = null;
  static pdfWorker = null; // app-owned: disposing a document must not destroy the shared worker
  // maximum number of unused inflated pgs: see Score.pgUnuse()
  static MAX_INFLATED = (navigator.deviceMemory >= 8) ? 8 : 6;

  static podiumJson(doc) {
    // @return the podium attachment of pdf-lib PDFDocument @doc, parsed, or null if it has none. Note
    // that PDFLib has no "high level" api for this, so its a bit involved. Code adapted from
    // //github.com/Hopding/pdf-lib/issues/534.
    let { PDFArray, PDFDict, PDFName, PDFStream } = PDFLib;
    let Names = doc.catalog.lookupMaybe(PDFName.of("Names"), PDFDict);
    let EmbeddedFiles = Names?.lookupMaybe(PDFName.of("EmbeddedFiles"), PDFDict);
    let EFNames = EmbeddedFiles?.lookupMaybe(PDFName.of("Names"), PDFArray);
    for (let idx = 0, len = EFNames?.size() ?? 0; idx < len; idx += 2) {
      if (EFNames.lookup(idx).decodeText() != "podium") continue;
      let stream = EFNames.lookup(idx + 1, PDFDict).lookup(PDFName.of("EF"), PDFDict).lookup(PDFName.of("F"), PDFStream);
      try { return JSON.parse(new TextDecoder().decode(PDFLib.decodePDFRawStream(stream).decode())); }
      catch { return null; } // It's untrusted, so unreadable is as good as none.
    }
    return null;
  }

  static checkVersion(json) {
    // Warn if podium @json (of a pdf being opened or merged) was saved by a newer PODIUM (its
    // menu stash's version, see Menu.stashToJsonObj): this one may misread it (e.g. 2.3 shows
    // 3.0's crops as small pages, with misplaced ink). Compared part by part: 2.10 > 2.9.
    let [a, b] = [json?.menu?.version, _podiumVersion_].map((v) => String(v ?? "").split(".").map(Number));
    let i = a.findIndex((n, i) => n != (b[i] ?? 0));
    if (i >= 0 && a[i] > (b[i] ?? 0))
      dialog("This file was saved by a newer version of PODIUM, which this one may show wrongly: "
        + "saving it here could spoil it. To update PODIUM, reload it (in an installed app, close and reopen it).",
        { OK: { svg: "OK" } });
  }

  // maximum depth of undo stack
  static MAX_UNDO = (navigator.deviceMemory >= 8) ? 8 : 6;

  static pdfDate(str) {
    // A pdf date string ("D:YYYYMMDDHHmmSSOHH'mm'", all but the year optional) as a
    // Date, or null if it isn't one
    let m = /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?([Z+-])?(\d\d)?'?(\d\d)?'?$/.exec(String(str).trim());
    if (!m) return null;
    let [, y, mo = "01", d = "01", h = "00", mi = "00", s = "00", o, oh = "00", om = "00"] = m;
    let tz = !o ? "" : o == "Z" ? "Z" : `${o}${oh}:${om}`; // No offset means local time.
    let date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}${tz}`);
    return isNaN(date) ? null : date;
  }

  // Define constants to identify the various sources that Scores
  // can be created from.  These will be strings that are shown to
  // users, so they should be meaningful.
  // Note: internally created Scores will have a null source until
  // they are saved, then reopened.
  static sources = Object.freeze({
    local: "Local",
    gdrive: "Drive",
    dbx: "Dropbox",
    odrive: "OneDrive",
    url: "WWW",
  });

  static async newScore(pgKnt, width, height, color) {
    // Make a new score of blank pages, with no pdf behind them: what the New panel creates.
    // @pgKnt the number of pages
    // @width, @height each page's size, in page points (see class Pg)
    // @color each page's background color, as #rrggbbaa
    let score = new Score();
    for (let i = 1; i <= pgKnt; i++) {
      let pg = new Pg(score, width, height, null, null, color);

       /*
        // for testing only, add a page number to each pg:
        await pg.inflate();
        pg.canvas.add(new fabric.Textbox("pg " + i, { left:80, top:80, fontSize:80}));
        pg.deflate();
      */
      /*
        // For testing only, add  small and large pg to test the
        // Pg padding mechanism provided by layouts:
        if (i == 1) pg = new Pg(score, width / 10, height / 2, null, null, "#f00");

        else if (i == 3) pg = new Pg(score, width / 2, height / 4, null, null, "#f00");
        else if (i == 5) pg = new Pg(score, width / 4, height /2, null, null, "#0f0"); 

        else if (i == 7) pg = new Pg(score, width * 4, height * 1, null, null, "#00f"); 
        else if (i == 9) pg = new Pg(score, width * 5, height * 1, null, null, "#888"); 
        else pg = new Pg(score, width, height, null, null, "#fff");
        // else pg = new Pg(score, width, height, null, null, "#000");
      */
      await score.pgAdd(pg, i, false);
    }
    // don't init score until after pgs are added, or layouts will fail
    await score.init(null, null, `Opus ${Math.floor(Math.random() * 100) + 1}.pdf`);
    score.setDirty(false);
    return score;
  }

  static visit(score, updates = null, path = null) {
    // This method maintains/updates the "recently visited" list displayed
    // in the OpenPanel and SavePanel.
    //
    // @score object that defines at least { source,name, path }. Usually, but not
    // necessarily, a Score instance.  The recent list is searched for
    // an entry with exactly matching source,name, and path, and that
    // entry is removed.  Then:
    // @updates if non null, an object containing fields that are assigned
    // to the matched score object.  The resulting object is assigned to
    // the head of the recent stack. If null, this is all skipped, so the
    // operation effectively deletes the matched score entry.
    // @path if non-null, then invokes unique path processing:
    //    If score is non-null, then any score with a matching
    //    path entry has it's path updated.  If score is null,
    //    then the entry is removed.
    // examples:
    // visit({source:"xxx"}, <<ignored>>, "/usr/bin") Removes every entry with
    //   a path element of "/usr/bin"
    // visit(score, <<ignored>>, "/usr/bin") Changes the path element
    //   for every list entry that matches score.path to "/usr/bin"
    // visit(score)  // delete score entry, if it exists
    // visit(score, {}) // deletes score entry, if it exists,
    // then inserts new entry for score at list head
    //  visit(score, { name:newName} deletes if exists, then updates
    //         name field of score, then reinserts at list head
    //  visit(score, {name:newName, size:newSize, modified: <<timestamp>>}
    //        deletes entry if exists, updates score, then reinserts at list head

    let recent = JSON.parse(localStorage.getItem("recent") || "[]");
    // a path change (i.e. a folder rename) affects potentially many recent list entries
    if (path) {
      for (let i = 0; i < recent.length; i++) {
        let entry = recent[i];
        if (entry.source == score.source && entry.path == score.path) entry.path = path;
      }
      localStorage.setItem("recent", JSON.stringify(recent));
      return;
    }
    // non-path change...at most 1 entry
    let prev;
    for (let i = 0; i < recent.length; i++) {
      let entry = recent[i];
      if (entry.source == score.source && entry.name == score.name && entry.path == score.path) {
        prev = recent.splice(i, 1)[0];
        break;
      }
    }
    if (updates) {
      recent.unshift({
        name: score.name,
        source: score.source,
        path: score.path,
        size: updates.size || prev?.size || "?",
        created: "created" in updates ? updates.created : prev?.created || "?",
        modified: "modified" in updates ? updates.modified : prev?.modified || "?",
      });
    }
    if(recent.length > 20) recent.length = 20; // limit to 20 most recent
    localStorage.setItem("recent", JSON.stringify(recent));
  }

  // meta-info about the score
  name = null; // score's named: from constructor
  path = null; // score's path, excluding name, if available: from constructor
  source = null; // score's source (where did score come from?), if available: from constructor
  size = null; // score's size in bytes
  now = Date.now();
  created = this.now;
  modified = this.now;
  // The original pdf's metadata (its Info: Title, Author, CreationDate...), or null for a
  // score Podium made from scratch. Kept in Podium's attachment, since each save rewrites
  // the pdf's own Info (its ModDate, at least).
  pdfInfo = null;
  encrypted = false;    // true if PDF has an encryption dictionary
  permissions = null;   // array of allowed PermissionFlag values, or null if no encrypt dict

  embeddedFonts = null; // Used by this.toPDF() to prevent fonts from being embedded more than once
  maxHeight = -1; // maxHeight among all pg's in score
  maxWidth = -1; // maxWidth among all pg's in score
  pgs = []; // array of Pg instances for all pages in a score
  undoStack = []; // page operations to undo: {added: [pgs]} for pgAdd() or a merge (see bindScore), {cut: [pgs], pn} for pgCut(),
  // {crops: [[pg, crop]], src} for pgCrop(), {turned: [pgs], q, crops: [their crops before]} for pgTurn()
  mozDoc = null; // reference to mozilla pdflib document, if available
  loadingTask = null;
  disposed = false;
  disposePromise = null;
  pendingExports = new Set();
  pendingInflates = new Set();
  quality = 2; // pdf rendering quality: see Pg.renderPdf()
  dirty = false; // true iff score has been modified (i.e. requires saving) 
  numbers = null ; // reference to numbers menu cell stash
  details = null ; // reference to details menu cell stash
  layout = null ; // reference to active layout's menu cell stash
  _unsupportedFeatures = null; // Set of feature IDs reported by PDF.js
  _brokenPDFWarned = false; // true if user has been notified about broken rendering

  constructor() {
    // Since constructing a score calls async functions, and since a constructor
    // can't be marked async, the constructor must be invoked as:
    //      await new Score().init(....)<<<.activate()>>>;
    // @clear if true (default), pasteBuffer is cleared.
  }

  async init(source, path, name, pdfData=null, activate=true, pages=null) {
    try {
      return await this.initAux(source, path, name, pdfData, activate, pages);
    } catch(error) {
      await this.dispose();
      throw error;
    }
  }

  async initAux(source, path, name, pdfData, activate, pages) {
    // Initialize a new Score, always called as part of the constructor, ex. await new Score().init(...)
    // @source one of Score.sources, identifies the data source that provides the score's data.
    //  For new scores (no external data sources), this is just null.
    // @path identifies the file path in the data source (not including name), or null for new scores.
    // @name identifies the file name of the data source (not including path)
    // @pdfData bytearray containing pdf file, or null for new scores. 
    // @activate make this score the "active" score
    // @pages optional page json by (1-based) page number, instead of the pdf's attachment's (see bindScore)

    Object.assign(this, { source, path, name });
    // Reset quality to default; will be overridden by scoreJson if stored in the PDF
    this.quality = 2;
    // Initialize page undo stack
    this.undoStack = [];
    this.maxUndo = 10;

    // Each score starts with no saved pan-zoom; the score's own (if it saved one)
    // is restored below by stashFromJsonObj. Clearing here — before that restore,
    // and before the active layout's destructor runs (which is too late, since the
    // restore has already happened) — prevents a previous score's pz from carrying
    // over while letting this score's own restored pz survive.
    if (activate)
      for (let c of Object.values(_menu_.rings.layout.cells)) c.stash.pz = null;

    if (pdfData) {
      this.size = pdfData.byteLength;
      if (!window.pdfjsLib) {
        // Mozilla's pdfjsLib is loaded on demand from mozSrc and mozWorkerSrc, base64-encoded,
        // gzipped strings defined globally.
        let pdfUrl = URL.createObjectURL(await inflate(mozSrc));
        mozSrc = null; // allow gc
        window.pdfjsLib = await import(pdfUrl);
        URL.revokeObjectURL(pdfUrl);
        let mozWorkerUrl = URL.createObjectURL(await inflate(mozWorkerSrc));
        let mozWorker = new Worker(mozWorkerUrl, { type: "module" });
        // A module worker fetches its script asynchronously, so the blob URL
        // must stay valid until that fetch lands — revoking right after the
        // constructor returns races the fetch. The worker's first message (or
        // an error) proves the script has loaded and executed, so it's safe to
        // release the URL then and let the source blob be GC'd.
        let revokeListeners = listen(mozWorker, ["message", "error"], () => {
          URL.revokeObjectURL(mozWorkerUrl);
          unlisten(revokeListeners);
        });
        window.pdfjsLib.GlobalWorkerOptions.workerPort = mozWorker;
        mozWorkerSrc = null; // allow gc
      }

      // Explicit ownership keeps document.destroy() from destroying the shared worker.
      Score.pdfWorker ||= window.pdfjsLib.PDFWorker.fromPort({
        port: window.pdfjsLib.GlobalWorkerOptions.workerPort,
      });
      let loadingTask = this.loadingTask = window.pdfjsLib.getDocument({
        data: pdfData, worker: Score.pdfWorker,
      });

      // detect non-standard or missing features (fonts, non-standard compression, etc)
      loadingTask.onUnsupportedFeature = (featureId) => {
        if (!this.unsupportedFeatures) this.unsupportedFeatures = new Set();
        this.unsupportedFeatures.add(featureId);
      };

      // is this an encrypted pdf?
      loadingTask.onPassword = async (callback, reason) => {
        let password = await new Promise(resolve => {
          let msg = reason == 1
            ? "Incorrect password. Please try again.<br><br><input type='password' style='width:100%' placeholder='Password'>"
            : "This PDF is password-protected.<br><br><input type='password' style='width:100%' placeholder='Password'>";
          let dlg = dialog(msg, { Open: { svg: "Open" }, Cancel: { svg: "Cancel" } }, (e, prop, tag, args) => {
            let pw = args.elm.querySelector('input').value;
            args.close();
            resolve(tag == "Open" && pw ? pw : "");
          });
          listen(dlg, 'cancel', () => resolve(""));
          setTimeout(() => dlg.querySelector('input')?.focus(), 50);
        });
        if (password) { callback(password); return; }
        loadingTask.destroy();
      };

      this.mozDoc = await loadingTask.promise;

      // A score must always have at least one page (see pgCut's last-page guard).
      // A zero-page PDF is non-conforming per the spec but can be produced (e.g.
      // pdf-lib's PDFDocument.create()+save()); PDF.js loads it with numPages 0.
      // Reject it at the door so the rest of the app never sees an empty score.
      if (this.mozDoc.numPages == 0) {
        toast("This PDF has no pages.");
        let err = new Error("PDF has no pages");
        err.handled = true; // tells open() callers we've already surfaced this to the user
        throw err;
      }

      // Grab pdf metadata's info, if available
      let meta = await this.mozDoc.getMetadata();
      this.pdfInfo = meta ? meta.info : null;

      // Check for encryption — permissions array means an Encrypt dict exists.
      let perms = await this.mozDoc.getPermissions();
      this.permissions = perms;
      if (perms) {
        this.encrypted = true;
        // Warn only when modification-relevant bits (Modify=8, Annotate=32) are denied.
        if (!perms.includes(8) || !perms.includes(32))
          dialog("This PDF restricts modifications — saving annotations or other changes may not be possible.", { OK: { svg: "OK" } });
      }

      // Grab podium attachment, if available
      let scoreJson = null;
      let podiumAttachment = (await this.mozDoc.getAttachments())?.podium;
      if (podiumAttachment) {
        // scoreJson, if it exists
        scoreJson = JSON.parse(new TextDecoder().decode(podiumAttachment.content));
        if (activate) Score.checkVersion(scoreJson);
        this.created = scoreJson.created || this.created;
        this.modified = scoreJson.modified || this.modified;
        if ("pdfInfo" in scoreJson) this.pdfInfo = scoreJson.pdfInfo;
        // Otherwise it was saved by an older Podium: the pdf's Info is the best guess at the
        // original's, unless Podium made the score itself.
        else if (/^Podium vers\./.test(this.pdfInfo?.Creator)) this.pdfInfo = null;
        this.quality = scoreJson.quality ?? this.quality;
        if(activate) { // don't use stashed values if not activating!
          // Clear the layer table before merging this score's in. The stash is
          // global, and stashFromJsonObj only overwrites cells the attachment
          // actually carries — so a score saved before layers existed would
          // silently inherit the previously open score's layers, and its untagged
          // ink would be migrated onto a layer belonging to a different score.
          // activate() then mints this score a fresh first layer (ensureLayers).
          _menu_.rings.score.cells.layers.stash.layers = [];
          _menu_.stashFromJsonObj(scoreJson.menu, "score");
        }
      } else if(activate) {
        let defaults = JSON.parse(_menu_.stashDefaults);
        let { page, score } = _menu_.rings;
        Object.assign(page.cells.numbers.stash, defaults.page?.cells?.numbers);
        Object.assign(score.cells.details.stash, defaults.score?.cells?.details);
        Object.assign(score.cells.layers.stash, defaults.score?.cells?.layers);
        this.quality = score.cells.details.stash.quality ?? this.quality;
      }
      // create a Pg instance for every pdf page, and calculate the
      // max {width/height} over all pgs.
      for (let i = 1; i <= this.mozDoc.numPages; i++) {
        let mozPage = await this.mozDoc.getPage(i);
        // Use the viewport, not mozPage.view: the viewport applies the page's
        // /Rotate, so pg dimensions match what renderPdf will actually draw
        // (a 90/270-rotated page swaps width and height). It's the viewport of the page's own box,
        // not of a CropBox that Podium saved for a crop: see Pg.viewport.
        let pgJson = (pages ?? scoreJson?.pages)?.[i] ?? null;
        let box = Pg.boxOf(pgJson) ?? [...mozPage.view];
        let { width, height } = Pg.viewport(mozPage, box, { scale: 1 });
        this.pgs.push(new Pg(this, width, height, pgJson, i));
        this.pgs.at(-1).box = box;
        this.pgs.at(-1).crop = Pg.cropOf(pgJson, width, height);
        this.pgs.at(-1).bookmark = Pg.bookmarkOf(pgJson);
        this.pgs.at(-1).legacyStamps = !!pgJson && pgJson.marked !== true; // (see Pg.legacyStamps)
        this.maxWidth = Math.max(width, this.maxWidth);
        this.maxHeight = Math.max(height, this.maxHeight);
      }
    }

    else if(activate) {
      let defaults = JSON.parse(_menu_.stashDefaults);
      Object.assign(_menu_.rings.page.cells.numbers.stash, defaults.page?.cells?.numbers);
      Object.assign(_menu_.rings.score.cells.details.stash, defaults.score?.cells?.details);
      Object.assign(_menu_.rings.score.cells.layers.stash, defaults.score?.cells?.layers);
      this.quality = _menu_.rings.score.cells.details.stash.quality ?? this.quality;
    }

    if(activate) await this.activate();
    return this;
  }

  dispose() {
    // Idempotent: exports already in progress retain their document until finished.
    if(this.disposePromise) return this.disposePromise;
    this.disposePromise = this.disposeAux();
    return this.disposePromise;
  }

  async disposeAux() {
    await Promise.allSettled([...this.pendingExports]);
    this.disposed = true;
    if(Layout.activeLayout?.score === this) {
      Layout.activeLayout.destructor();
      Layout.activeLayout = null;
    }
    if(Score.activeScore === this) {
      Score.activeScore = null;
      // release the file (or Camera tab photos) loaded for merging (a merge itself puts a
      // file back: see layout.js)
      _menu_.rings.page.cells.merge.pdfData = _menu_.rings.page.cells.merge.photos = null;
    }
    if(_score_ === this) _score_ = null;
    if(EditPanel.pzrTarget?.canvas?.pg?.score === this) EditPanel.update(null); // Otherwise it keeps this score alive.
    let paste = _menu_.rings.page.cells.paste;
    let pasted = paste.pgs?.[0]?.score === this ? paste.pgs : [];
    if(pasted.length) paste.pgs = null;
    let pages = new Set([...this.pgs, ...pasted, ...this.undoStack.flatMap((entry) => entry.added ?? entry.cut ?? [])]);
    for(let pg of pages) pg.deflate(true);
    await Promise.allSettled([...this.pendingInflates]);
    for(let pg of pages) pg.clearThumb();
    try {
      if(this.mozDoc) await this.mozDoc.destroy();
      else if(this.loadingTask) await this.loadingTask.destroy();
    } finally {
      this.mozDoc = this.loadingTask = null;
      this.pgs = [];
      this.undoStack = [];
    }
  }

  async activate() {
    // There can be only 1 "active" score at a time...call activate to make this
    // instance the active score
    if(this.disposePromise) throw new Error("Cannot activate a disposed score");
    if(Score.activeScore && Score.activeScore !== this)
      await Score.activeScore.dispose();
    Score.activeScore = this;
    _score_ = this;
    this.numbers = _menu_.rings.page.cells.numbers.stash;
    this.details = _menu_.rings.score.cells.details.stash;
    Score.ensureLayers(); // a score may predate layers, or have lost its stash
    this.setTitle();
    // update the _menu_ state for this Score instance:
    _menu_.enableCells(["ink", "page", "layout", "score/save", "score/close", "score/details", "score/layers", "score/print"]);
    this.syncInkRing(); // ...but not the ink ring, if this score's top layer is muted
    _menu_.enableCells("ink/undo", false); // nothing to undo yet
    _menu_.closePanels();
    document.dispatchEvent(new CustomEvent("scoreOpened"));
    _menu_.enableCells("page/undo", this.undoStack.length > 0);
    // clear any pgs from paste cell...could be left over from previous score, if any
    _menu_.rings.page.cells.paste.pgs = null ;
    _menu_.enableCells("page/paste", false);
    // nothing can be merged into a copy protected score, and it's printed only if it permits it (permission 4)
    _menu_.enableCells("page/merge", !this.encrypted);
    _menu_.enableCells("score/print", !this.encrypted || this.permissions.includes(4));
    this.pgRefresh();
    // Sync quality to stash so InfoPanel slider shows correct value
    _menu_.rings.score.cells.details.stash.quality = this.quality;
    panels.DetailsPanel.get(_menu_.rings.score.cells.details).refresh();
    // layout the score using current active layout, defaulting to book layout
    _menu_.reset();
    // temporarily activate the layout ring
    _menu_.activateRing(_menu_.rings.layout);
    let layoutKey = _menu_.rings.layout.stash.active || "book" ;
    let cell = _menu_.rings.layout.cells[layoutKey];
    _menu_.activateCell(cell);
    // restore the score ring
    _menu_.activateRing(_menu_.rings.score) ;
    await Layout.open(cell);
    return this;
  }

  async bindScore(pdfData, pn = null, from = 1, to = Infinity, ink = true, srcLayers = null) {
    // bind all pages from a given score to this score: i.e. given some score's
    // @pdfData, append all of its pages (or just pages @from..@to, one-based) to this score,
    // with their annotations iff @ink.
    // @pn one-based index of where to insert the pages from pdfData.
    //     ..when null or < 1, converted to 1 (i.e. first page).
    // @srcLayers optional layer table for the incoming pages, naming the layers
    //     their annotations are tagged with. Normally read from pdfData's own podium
    //     attachment; passed in for the shared paste buffer, whose pdf cannot
    //     carry it (see SharedBuffer.contents).
    pn = clamp(pn, 1, this.pgs.length + 1) -1; // convert pn to 0-based in [0, this.pgs.length-1]
    let { PDFDocument } = PDFLib;
    let pgCount = this.pgs.length;
    let { doc: docA, json: jsonA } = await this.toPdf("stamp", true); // this is the current document
    let docB = await PDFDocument.load(pdfData); // this document contains pages to merge
    let copiedPages = await docA.copyPages(docB, docB.getPageIndices().slice(from - 1, to));
    copiedPages.forEach((page,idx) => docA.insertPage(pn + idx, page));
    let mergedPdfData = await docA.save();
    let copyKnt = copiedPages.length;

    // Build the merged score's page json, in its new page order: docA's pages, with docB's inserted
    // after page pn (so docA's later pages move down by copyKnt). Without @ink, docB's pages keep
    // only how they look (bookmark, crop and box), not their annotations.
    let jsonB = Score.podiumJson(docB);
    Score.checkVersion(jsonB);
    let [a, b, pages] = [jsonA.pages, jsonB?.pages ?? {}, {}];
    for (let i = 1; i <= pgCount + copyKnt; i++) {
      let pgJson = i <= pn ? a[i] : i > pn + copyKnt ? a[i - copyKnt] : b[from - 1 + i - pn];
      if (i > pn && i <= pn + copyKnt && !ink)
        pgJson = pgJson && { objects: [], bookmark: pgJson.bookmark, crop: pgJson.crop, box: pgJson.box };
      pages[i] = pgJson ?? null;
    }
    // The inserted pages' annotations arrive tagged with their own layer ids; the table that names
    // those layers travels in docB's attachment (or, from the paste buffer, @srcLayers), so
    // reconcile the two before the merged score is built from these pages (see mergeLayers).
    let incoming = [];
    for (let i = pn + 1; i <= pn + copyKnt; i++) incoming.push(...(pages[i]?.objects ?? []));
    this.mergeLayers(incoming, srcLayers ?? jsonB?.menu?.score?.cells?.layers?.layers);
    let mergedScore = await new Score().init(this.source, this.path, this.name, mergedPdfData, false, pages);
    // A new score restarts undo history (the old one's pages aren't in it), with the merge itself:
    // undone, all its pages are cut at once (see pgUndo)
    mergedScore.undoStack = [{ added: mergedScore.pgs.slice(pn, pn + copyKnt) }];
    mergedScore.pgRefresh();
    mergedScore.setDirty();
    return mergedScore;
  }

  getActiveObject() {
    // class Pg has logic to ensure that there is at most 1 pg with
    // an active fabric Object: this functions returns it, or none.
    for (let pg of this.pgs) if (pg.inflated && pg.inUse && pg.canvas.getActiveObject())
       return pg.canvas.getActiveObject();
    return null;
  }

  pgAdd(pg, pn, push=true) {
    // Add a new page (or an array of them, in order) as page pn (1-based), possibly numbered
    let pgs = [pg].flat();
    this.pgs.splice(pn - 1, 0, ...pgs);
    this.setDirty();
    if(push) {
      this.undoStack.push({ added: pgs });
      this.trimUndo();
    }
    this.pgRefresh();
    return pg;
  }

  pgCut(pn, push=true, count=1) {
    // cut @count pages starting at
    // @pn (1-based), as one undo entry
    // @return the cut pages for possible pasting as part of cut/paste operation
    let cutPgs = this.pgs.splice(pn - 1, count);
    this.pgRefresh(); // The frame may shrink, if the cut pages were the widest or the tallest.
    this.setDirty();
    if(push) {
      this.undoStack.push({ cut: cutPgs, pn });
      this.trimUndo();
      _menu_.enableCells("page/undo");
    }
    return cutPgs;
  }

  pgMv(fromPn, toPn, count=1) {
    // move the @count pgs at fromPn s.t. the first is at toPn (1-based)
    fromPn = clamp(fromPn, 1, this.pgs.length - count + 1);
    toPn = clamp(toPn, 1, this.pgs.length - count + 1);
    if(fromPn != toPn) {
      this.setDirty();
      let pgs = this.pgs.splice(fromPn - 1, count);
      this.pgs.splice(toPn - 1, 0, ...pgs);
    }
  }

  pnOf(pg) {
    // @return the 1-based page number of the give pg instance, or 0 if not found
    return this.pgs.indexOf(pg) + 1;
  }

  pgRefresh() {
    // Work out the frame (see class Pg) again, from the pages the score has now: called whenever
    // pages are added, cut or turned. Then enable or disable the cells that depend on the pages.
    // If there are no pgs, the frame is left as it was.
    if (this.pgs.length) {
      this.maxWidth = this.maxHeight = -1;
      this.pgs.forEach((pg, index) => {
        this.maxWidth = Math.max(pg.width, this.maxWidth);
        this.maxHeight = Math.max(pg.height, this.maxHeight);
      });
    }
    // looks like were calling this for score in pgbuffer....
    if(Score.activeScore === this) {
      _menu_.enableCells("page/undo", this.undoStack.length > 0);
      _menu_.enableCells("page/cut", this.pgs.length > 1); // forbid cutting last pg, otherwise allow
      let detailsCell = _menu_.rings.score?.cells.details;
      if (detailsCell && panels[detailsCell.key]) panels[detailsCell.key].refresh();
    }
  }

  pgCropped(pg) {
    // A crop gesture on @pg has paused (see Pg.cropBy). Give its new crop to every page the
    // layout says the crop covers: in Table's Marked, the whole section, elsewhere just @pg.
    // The change is a page undo entry.
    let [was] = pg.cropWas;
    pg.cropWas = null;
    this.pgCrop(Layout.activeLayout?.cropPgs(pg) ?? [pg], () => ({ ...pg.crop }), pg, was);
    _panels_.crop?.surface.update(pg); // The panel crops the page last cropped.
  }

  pgCrop(pgs, cropOf, src = null, was = null) {
    // Set the crop of each of @pgs to cropOf(pg), as a page undo entry. When the change comes
    // from a gesture on page @src, the gesture has already cropped @src, and @was is its crop
    // before. A gesture that pauses and goes on makes several calls: if the last undo entry is
    // this gesture's own, on the same pages, the call adds to it rather than making a new one,
    // so one undo takes back the whole gesture.
    let top = this.undoStack.at(-1);
    if (!(src && top?.src === src && top.crops.length == pgs.length && top.crops.every(([pg], i) => pg === pgs[i]))) {
      this.undoStack.push({ crops: pgs.map((pg) => [pg, pg === src ? was : pg.crop && { ...pg.crop }]), src });
      this.trimUndo();
      _menu_.enableCells("page/undo", true);
    }
    this.setDirty();
    for (let pg of pgs) if (pg !== src) pg.setCrop(cropOf(pg));
  }

  async pgCropAuto(pgs, progress = null) {
    // Crop each of @pgs to its printed content (see Pg.autoCrop), all as one page undo entry.
    // A page with no printed content, or one that fails to draw, keeps the crop it had.
    // @progress if given, called as progress(done, total) after each page has been looked at, so
    //   that a caller can show how far it's got (the Crop panel does, on the Shade: see
    //   CropPad.autoCrop)
    // @return the number of pages cropped, or null if the score was closed meanwhile
    let crops = new Map();
    for (let pg of pgs) {
      crops.set(pg, await pg.autoCrop().catch(() => null));
      progress?.(crops.size, pgs.length);
    }
    if (this.disposed) return null;
    this.pgCrop(pgs, (pg) => crops.get(pg) ?? pg.crop);
    return pgs.filter((pg) => crops.get(pg)).length;
  }

  async pgTurn(pgs, q = 1, was = null) {
    // Turn @pgs @q quarter turns clockwise (see Pg.turnBy), as a page undo entry. An undo calls
    // this too, with @was, the pages' crops before the turn, to put back; it makes no entry.
    // Turning can change the frame (see class Pg), since a page's width and height swap. Then the
    // turned pages' crops are reshaped to the new frame's shape, while the undo entry keeps them as
    // they were, and every page on screen is fitted again.
    let crops = pgs.map((pg) => pg.crop && { ...pg.crop });
    for (let pg of pgs) await pg.turnBy(q);
    if (this.disposed) return;
    if (!was) {
      this.undoStack.push({ turned: pgs, q, crops });
      this.trimUndo();
    }
    this.setDirty();
    this.pgRefresh();
    pgs.forEach((pg, i) => pg.crop = was ? was[i] : pg.crop && pg.frameCrop(pg.crop));
    for (let pg of this.pgs) if (pg.inflated || pgs.includes(pg)) pg.setCrop(pg.crop);
    await Layout.activeLayout?.build(false);
  }

  trimUndo() {
    // Keep only the last maxUndo page undo entries. A dropped entry may hold the only reference
    // to a page that was cut: if that page isn't back in the score or in the Paste cell, it's
    // released.
    while (this.undoStack.length > this.maxUndo)
      for (let pg of this.undoStack.shift().cut ?? [])
        if (!this.pgs.includes(pg) && !_menu_.rings.page.cells.paste.pgs?.includes(pg)) pg.deflate(true);
  }

  async pgUndo() {
    // Undo the last page operation, each kind its own way: a turn is turned back, cropped pages
    // get their old crops, cut pages go back where they were, and added pages are cut again.
    if(this.undoStack.length) {
      // Each entry records what to undo itself, rather than marking its pages, since one page can
      // be in two entries: cut, and then pasted back in. Added pages are cut from wherever they
      // are now, because moves aren't undone and they may have been moved since. A merge's
      // pages, for one, are all cut together.
      let entry = this.undoStack.pop();
      this.setDirty();
      if(entry.turned) await this.pgTurn(entry.turned, -entry.q, entry.crops);
      else if(entry.crops) entry.crops.forEach(([pg, crop]) => pg.setCrop(crop));
      else if(entry.cut) this.pgAdd(entry.cut, entry.pn, false);
      else entry.added.forEach((pg) => this.pgCut(this.pnOf(pg), false));
    }
    _menu_.enableCells("page/undo", this.undoStack.length);
  }

  async pgUse(pn, nonblocking=true) {
    // A layout "uses" a pg while it has it mounted, and "unuses" it when it unmounts it (see
    // pgUnuse). Mounted isn't only shown: a layout mounts pages it expects to show soon, such as
    // Book's pages either side of the open spread, ready for a flip, and Scroll's pages around
    // the current one. A pg in use is inflated, given its canvases, if it isn't already, and its
    // lastUsed time is updated. Unused pgs aren't deflated at once either: pgUnuse keeps the most
    // recently used of them inflated, up to Score.MAX_INFLATED, in case they're shown again.
    // @pn the pg's number, 1-based
    // @nonblocking when true, a pg with a pdf page behind it first shows a placeholder, and its
    //   pdf is drawn after this returns, replacing the placeholder
    // @return the pg, or null if there's no page @pn
    pn = parseInt(pn);
    if (pn > this.pgs.length || pn < 1) return null;
    let pg = this.pgs[pn - 1]; // this.pgs is 0-based
    pg.inUse = true;
    await pg.inflate(true, nonblocking);
    pg.lastUsed = performance.now();
    return pg;
  }

  pgUnuse(pg) {
    // Stop using @pg (see pgUse): a layout has unmounted it, so it may now be deflated.
    if (!pg.inUse) return;
    pg.inUse = false;

    // It isn't deflated at once. Up to Score.MAX_INFLATED unused pgs stay inflated, in case
    // they're shown again, and beyond that the least recently used are deflated. A pg is never
    // deflated here while the Magnify panel is showing it (magnifierHold), or while it's being
    // written into a pdf, for a save, print or copy, or drawn as a thumbnail (tempHolds).
    let deflatable = this.pgs.filter((pg) => pg.inflated && !pg.inUse && !pg.magnifierHold && pg.tempHolds == 0);
    deflatable.sort((a, b) => b.lastUsed - a.lastUsed);
    while (deflatable.length > Score.MAX_INFLATED) {
      deflatable.pop().deflate();
    }
  }

  setDirty(dirty=true) {
    this.dirty = dirty;
  }

  get layers() {
    // The score's layer table: array order == draw order, LAST entry is the top
    // (editable) layer. It lives in the score-ring "layers" cell stash, which is
    // per-active-score storage (storage:"score"), so it is only meaningful for the
    // active score: any other Score instance — the shared paste buffer's, a score
    // being read for a merge — reads as no layers and is treated as full ink.
    // Read through every time: loading a score REPLACES this array (Object.assign
    // in stashFromJsonObj), so a cached reference would go stale.
    if (this !== Score.activeScore) return [];
    return _menu_.rings.score.cells.layers.stash.layers ?? [];
  }

  get activeLayerId() {
    // The top layer: the only editable one, so all new ink lands on it.
    return this.layers.at(-1)?.id ?? null;
  }

  layerInk(layerId) {
    // The ink level of a layer: a factor in [0,1] multiplying the transparency an
    // annotation already carries. An unknown layer reads as full ink, so an annotation can
    // never be lost to a missing table entry.
    let layer = this.layers.find((l) => l.id == layerId);
    return layer ? clamp(layer.ink ?? 1, 0, 1) : 1;
  }

  static newLayerId() {
    // Layer ids are random and are never shared between scores — not even for a
    // score's first layer. Two scores made separately must not collide, or
    // importing pages from one into the other would pour their annotations into a layer
    // that merely looks like the same one. Copies of the SAME score do share ids,
    // which is exactly what lets a teacher's marked-up copy come back into the
    // original on the right layers. Long enough that a chance collision — an
    // unwanted merge on import — is not a thing anyone will meet.
    return Math.random().toString(36).slice(2, 10);
  }

  static ensureLayers() {
    // Guarantee a usable layer table. Scores saved before layers existed arrive
    // without one, as do scores whose stash was rejected on a version mismatch.
    // The first layer is minted HERE rather than in the cell's default stash,
    // because that default is shared by every score and layer ids must not be.
    let stash = _menu_.rings.score.cells.layers.stash;
    if (!Array.isArray(stash.layers)) stash.layers = [];
    if (stash.layers.length == 0)
      stash.layers = [{ id: Score.newLayerId(), name: "Layer 1", ink: 1 }];
    // An entry that lost its id would match nothing — and match everything else
    // that lost one, on the next import. Give it a fresh one.
    for (let layer of stash.layers) layer.id ??= Score.newLayerId();
  }

  applyLayers() {
    // Re-apply the layer table to every inflated page and repaint. Deflated pages
    // pick it up when they inflate.
    for (let pg of this.pgs) {
      if (!pg.inflated) continue;
      pg.applyLayers();
      pg.canvas.requestRenderAll();
    }
  }

  syncInkRing() {
    // There is nowhere for new ink to go when the top layer is showing none, so
    // the ink ring is disabled outright rather than explained. This belongs to the
    // score, not to LayersPanel: it has to hold with the panel closed, and it has
    // to be re-established when a score is opened with its top layer muted.
    if (this !== Score.activeScore) return;
    _menu_.enableCells("ink", (this.layers.at(-1)?.ink ?? 1) > 0);
  }

  mergeLayers(objs, srcLayers) {
    // Reconcile the layers of incoming pages (import / merge / paste) with this
    // score's table.
    // Layers are matched BY ID and ids are never remapped. Ids are random and
    // unique to the score that minted them (see newLayerId), so an id in common
    // means the pages genuinely came from THIS score - a copy of it, marked up
    // elsewhere and brought back - and its layers are reused rather than
    // duplicated. Two separately-made scores share nothing, so importing one into
    // the other always brings its layers in alongside, never folded into ours:
    // combining layers is something the user asks for, in the Layers panel.
    // An id this score already knows keeps the destination's own name and ink.
    // Names are NOT matched or deduplicated - two layers may share a name, which
    // is untidy but harmless; only ids mean anything.
    let layers = this.layers;
    if (!layers.length) return; // no table: not the active score (e.g. the paste buffer)
    // Flattened annotations belong to no layer (see Pg.freeze), and bring none with them.
    objs = objs.filter((obj) => !obj.flatten);
    let known = new Set(layers.map((l) => l.id));
    // Annotations from a score that predates layers carry no tag at all. They are not
    // this score's ink either, so they get a layer of their own.
    let untagged = objs.filter((obj) => obj.layerId == null);
    if (untagged.length) {
      let id = Score.newLayerId();
      for (let obj of untagged) obj.layerId = id; // these are the pages' own json objects
      srcLayers = [{ id, name: "Imported", ink: 1 }, ...(srcLayers ?? [])];
    }
    let wanted = [...new Set(objs.map((obj) => obj.layerId))];
    // Take the incoming layers in their own bottom-to-top order, so a stack that
    // meant something in the source still means it here.
    let srcOrder = new Map((srcLayers ?? []).map((l, i) => [l.id, i]));
    wanted.sort((a, b) => (srcOrder.get(a) ?? Infinity) - (srcOrder.get(b) ?? Infinity));
    // New layers land UNDER this score's top layer: the layer being drawn on
    // stays on top and stays editable, so an import can never quietly redirect
    // where the user's next annotation goes.
    let at = Math.max(layers.length - 1, 0);
    for (let id of wanted) {
      if (known.has(id)) continue;
      let src = srcLayers?.find((l) => l.id == id);
      let ink = clamp(src?.ink ?? 1, 0, 1);
      layers.splice(at++, 0, {
        id,
        // A score merged from a PDF that predates layers has no table to name
        // them from; the annotations are still kept, on a layer the user can rename.
        name: src?.name ?? "Imported",
        ink,
      });
      known.add(id);
    }
  }

  inkChanged() {
    // Announce that the score's ink has changed, so anything showing a tally of
    // it knows its figure has gone stale (see LayersPanel). Coalesced to one
    // event per turn of the loop: a paste, a merge or an undo can add or remove
    // a great many annotations in one go, and the listeners only need telling once.
    if (this.inkPending) return;
    this.inkPending = true;
    delay(1, () => {
      this.inkPending = false;
      document.dispatchEvent(new CustomEvent("inkChanged"));
    });
  }

  layerCounts() {
    // How many annotations sit on each layer, over the whole score, in one walk of its pages: a Map
    // of layer id to count. Counted as layerCount counts them.
    let counts = new Map(), bottomId = this.layers[0]?.id; // untagged ink counts as the bottom layer's
    for (let pg of this.pgs) {
      let objs = pg.inflated ? pg.canvas.getObjects() : pg.json?.objects;
      for (let obj of objs ?? []) {
        if (obj.flatten) continue; // page content, on no layer (see Pg.freeze)
        let id = obj.layerId ?? bottomId;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return counts;
  }

  layerCount(layerId) {
    // How many annotations sit on a layer, over the whole score. Deflated pages are
    // counted from their stored json rather than inflated: inflating a big score
    // just to label a slider would be ruinous.
    let n = 0;
    let bottomId = this.layers[0]?.id; // untagged ink counts as the bottom layer's
    for (let pg of this.pgs) {
      let objs = pg.inflated ? pg.canvas.getObjects() : pg.json?.objects;
      if (!objs) continue;
      // Flattened annotations are page content, on no layer (see Pg.freeze).
      for (let obj of objs) if (!obj.flatten && (obj.layerId ?? bottomId) == layerId) n++;
    }
    return n;
  }

  async walkPages(edit, onProgress) {
    // Apply an edit to every page of the score. Pages that are currently deflated
    // are inflated just long enough to be edited, then deflated again — which
    // re-serializes them (the toPdf pattern).
    // @edit (canvas) => boolean, true iff it changed anything on that page
    // @onProgress (pagesDone, total) => boolean, false to stop the walk
    // @return true iff every page was visited; false == stopped part way
    //
    // Layer edits are not undoable (the same rule as flatten), so the undo stack
    // of every page actually changed is reset: left alone it would hold
    // resurrectable copies of annotations whose layer has since moved or gone.
    for (let [n, pg] of this.pgs.entries()) {
      if (onProgress && onProgress(n, this.pgs.length) === false) return false;
      // Yield even when nothing below awaits (a page already inflated), so a
      // long walk can't wedge the ui and the shade's DISMISS stays live.
      await new Promise((resolve) => delay(1, resolve));
      let wasInflated = pg.inflated;
      if (!wasInflated) {
        if (!pg.json) continue; // no ink on this page at all
        await pg.inflate(false, false);
      }
      try {
        pg.suppressStateChange = true;
        if (edit(pg.canvas)) {
          pg.canvas.discardActiveObject();
          pg.undoStack = [pg.serialize(() => pg.canvas.toDatalessObject(Pg.customProps))];
          pg.thumbDirty = true;
          pg.canvas.requestRenderAll();
        }
      } finally {
        pg.suppressStateChange = false;
        if (!wasInflated) pg.deflate();
      }
    }
    return true;
  }

  async deleteLayer(layerId, onProgress) {
    // Delete a layer and every annotation on it.
    // The table is edited ONLY once every page has been walked. That ordering is
    // the whole safety story for stopping part way: the layer still exists, just
    // with fewer annotations, and nothing is left pointing at a layer that is gone.
    // (Doing it the other way round would strand annotations on a dead layer — and
    // since layerInk reads an unknown layer as full ink and sortLayers puts it on
    // top, they would reappear at full strength above everything.)
    let done = await this.walkPages((canvas) => {
      // A flattened annotation has no layer (see Pg.freeze), so it's never among them.
      let doomed = canvas.getObjects().filter((obj) => !obj.flatten && obj.layerId == layerId);
      if (!doomed.length) return false;
      canvas.remove(...doomed);
      return true;
    }, onProgress);
    if (!done) return false; // stopped: table untouched, so the layer survives
    let i = this.layers.findIndex((l) => l.id == layerId);
    if (i >= 0) this.layers.splice(i, 1);
    Score.ensureLayers(); // never leave a score with no layers at all
    this.applyLayers(); // the top layer may have changed: re-lock
    this.setDirty(true);
    return true;
  }

  async mergeLayer(layerId, onProgress) {
    // Merge a layer into the one directly below it in the pile: every annotation moves
    // down and the upper layer disappears. With reordering, this is enough to
    // combine any set of layers. Not undoable; same table-last rule as
    // deleteLayer, so stopping part way just leaves some annotations still above.
    let layers = this.layers;
    let i = layers.findIndex((l) => l.id == layerId);
    if (i < 1) return false; // unknown, or already at the bottom: nothing below
    let below = layers[i - 1];
    // The layer's ink is baked into each annotation on the way down. ink is a per-LAYER
    // multiplier, so an annotation leaving a layer set to 45% would otherwise jump to
    // full strength; folded into the annotation's own colour it keeps the strength it
    // had — exactly so when the layer below is at full ink — and from here on the
    // layer below's level applies to it.
    let bake = clamp(layers[i].ink ?? 1, 0, 1);
    let done = await this.walkPages((canvas) => {
      let hit = false;
      for (let obj of canvas.getObjects()) {
        if (obj.flatten || obj.layerId != layerId) continue; // flattened: on no layer (see Pg.freeze)
        if (bake != 1) Pg.bakeInk(obj, bake);
        obj.layerId = below.id;
        hit = true;
      }
      return hit;
    }, onProgress);
    if (!done) return false; // stopped: table untouched, both layers still there
    layers.splice(i, 1);
    // Annotations keep their relative order: they sat above the layer below, and
    // sortLayers is stable, so they stay on top of it inside the merged block.
    this.applyLayers();
    this.setDirty(true);
    return true;
  }

  setEditable(bool) {
    for (let pg of this.pgs) pg.setEditable(bool);
  }

  setSelectable(bool) {
    // when selectable, all objects on all pages
    // can be selected, rotated, scaled, and translated...otherwise not.
    // Flattened objects are frozen (see Pg.freeze) and never get controls back.
    for(let pg of this.pgs) {
      if(!pg.inflated) continue;
      if(!bool) pg.canvas.discardActiveObject();
        for (let obj of pg.canvas.getObjects()) {
          obj.hasControls = bool && !obj.flatten;
        pg.canvas.requestRenderAll();
    }}
  }

  setTitle() {
    if (!this.name) { document.title = `Podium (${_podId_})`; return; }
    let name = this.name.replace(/\.pdf$/i, "");
    let maxLen = 30;
    if (name.length > maxLen) {
      let half = (maxLen - 1) >> 1;
      name = name.slice(0, half) + "…" + name.slice(-half);
    }
    document.title = name;
  }

  async toPdf(ink = "stamp", doc = false, pns = null, print = false) {
    if(this.disposePromise) throw new Error("Cannot export a disposed score");
    let pending = this.toPdfAux(ink, doc, pns, print);
    this.pendingExports.add(pending);
    try {
      return await pending;
    } finally {
      this.pendingExports.delete(pending);
    }
  }

  async toPdfAux(ink, doc, pns, print) {
    // Use PDFLib to create PDF representation of this score.
    // @ink === none, skip fabric objects entirely (even as attachment??)
    //      === "stamp" add fabric object as stamp annotation
    //      === "pdf" add fabric object as pdf object
    // @doc if true, { doc, json } is returned: the PDF-LIB doc object, and the podium json
    //    attached to it (readable only once it's saved); otherwise the pdf bytes it produces.
    // @pns array of page numbers (1-based) to include, or null for all pgs
    // @print if the pdf is for printing: "crop", a cropped pg's crop fills its page, as in Podium;
    //   "full", a cropped pg prints its full page. Else false.
    try {
      // When shade is cancelled, set cancelPdf. This will interrupt lib-pdf when
      // it next calls waitForTick by calling our monkey-patched setTimeout
      _shade_.onCancel = () => { window.cancelPdf = true; };
      let srcPLibDoc = null;
      if (this.mozDoc) {
        try {
          // Try loading without ignoreEncryption - getData() should return decrypted data from PDF.js
          srcPLibDoc = await PDFLib.PDFDocument.load(await this.mozDoc.getData());
        } catch (err) {
          if (err.message?.includes('encrypted') || err.message?.includes('Encrypt')) {
            // Owner-password PDFs: content is viewable but pdf-lib rejects
            // the Encrypt dict. Retry ignoring encryption since PDF.js
            // already proved the content is accessible.
            try {
              srcPLibDoc = await PDFLib.PDFDocument.load(
                  await this.mozDoc.getData(), { ignoreEncryption: true }
              );
              // Verify pages are readable — AES-256 encrypted streams will
              // load but produce broken page objects.
              srcPLibDoc.getPages();
            } catch (err2) {
              let msg = pns ? "Due to copy protection, page can't be copied." : "Due to copy protection, score can't be saved.";
              let err = new Error(msg, { cause: "fileSrc" });
              // If full document, attach original data for potential fallback save
              if (pns == null) err.originalData = await this.mozDoc.getData();
              throw err;
            }
          } else {
            throw err; // Re-throw other errors
          }
        }
      }

      // Verify the catalog was parsed correctly
      if (srcPLibDoc && (!srcPLibDoc.catalog || typeof srcPLibDoc.catalog.Pages !== 'function'))
          throw new Error("PDF catalog corrupted.\nFile too large?\nTry splitting into sections.", { cause: "fileSrc"})

      let dstPLibDoc = await PDFLib.PDFDocument.create();
      dstPLibDoc.registerFontkit(window.fontkit);
      // Reset the embeddedFonts array: it prevents Pg instances from embedding same font twice.
      this.embeddedFonts = [];
      let now = new Date();

      // Snapshot the active layout's current pan-zoom into its cell stash so the save
      // captures the on-screen view (pz is otherwise only written on layout teardown).
      if (this == _score_) Layout.activeLayout?.capturePz();
      let attachment = {
        created: this.created,
        modified: now,
        maxWidth: this.maxWidth,
        maxHeight: this.maxHeight,
        quality: this.quality,
        pdfInfo: this.pdfInfo,
        pages: {},
        menu: _menu_.stashToJsonObj("score"),
      };
      let pLibPg;
      pns = pns || Array.from({length: this.pgs.length}, (_, i) => i + 1);
      for(let j = 0; j < pns.length; j++) {
        let pn = pns[j]; // 1-based
        let percent = Math.trunc((j / pns.length) * 100);
        _shade_.update(`Building page ${j + 1} of ${pns.length} (${percent}%)`);
        let pg = this.pgs[pn-1];
        // if pg is "backed" by a page in mozDoc (1-based), copy page to dstDoc, otherwise add a new "empty" page
        if (pg.mozPn) {
          pLibPg = dstPLibDoc.addPage((await dstPLibDoc.copyPages(srcPLibDoc, [pg.mozPn-1]))[0]);
        } else {
          pLibPg = dstPLibDoc.addPage([pg.width, pg.height]);
          if (pg.background) {
            let hex = pg.background.replace("#", "");
            let r = parseInt(hex.slice(0, 2), 16) / 255;
            let g = parseInt(hex.slice(2, 4), 16) / 255;
            let b = parseInt(hex.slice(4, 6), 16) / 255;
            let a = hex.length > 6 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
            pLibPg.drawRectangle({
              x: 0, y: 0,
              width: pg.width, height: pg.height,
              color: PDFLib.rgb(r, g, b),
              opacity: a,
            });
          }
        }
        checkCancel(); // If the user pressed Cancel, stop before adding this page's ink (see checkCancel)
        // Add the pg's ink to the page. For a print of a cropped page that's been straightened, first
        // turn its printed content as Podium shows it (see Pg.tiltPdf).
        if (print == "crop" && pg.mozPn && pg.crop?.on && pg.crop.a) pg.tiltPdf(pLibPg);
        let pgJson = await pg.toPdf(ink, pLibPg, print == "crop" ? "print" : print != "full");
        attachment.pages[j+1] = pgJson;
        if (print == "crop" && pg.crop?.on) {
          // A print shows the crop as Podium does, filling a page of the pg's own size: the CropBox
          // alone would print it at its original size, on a smaller page. So draw just the crop's area,
          // ink and all (even past the page's edges: in a print, the ink is baked in), scaled up onto a
          // new page of the crop's shape, and use that page instead. It keeps the old page's /Rotate.
          let crop = pLibPg.getCropBox(), [x0, y0, x1, y1] = pg.box ?? [0, 0, pg.width, pg.height];
          let k = Math.min((x1 - x0) / crop.width, (y1 - y0) / crop.height);
          let embedded = await dstPLibDoc.embedPage(pLibPg,
            { left: crop.x, bottom: crop.y, right: crop.x + crop.width, top: crop.y + crop.height });
          dstPLibDoc.removePage(dstPLibDoc.getPageCount() - 1);
          let page = dstPLibDoc.addPage([crop.width * k, crop.height * k]);
          page.setRotation(pLibPg.getRotation());
          page.drawPage(embedded, { x: 0, y: 0, xScale: k, yScale: k });
          // It's a new, uncropped page: reopened in Podium, it mustn't be cropped again.
          Object.assign(pgJson, { crop: null, box: undefined });
        }
        if(window.gc) window.gc();
      }

      // Attach the score's Podium data (its ink, crops, settings etc., as json) to the pdf, but not
      // if this is a print job: a printed copy needs only its pages, and if it's printed with Ink
      // off, the ink mustn't come along hidden in the attachment.
      if (!print) await dstPLibDoc.attach(new TextEncoder().encode(JSON.stringify(attachment)), "podium", {
        mimeType: "application/json",
        description: "podium json metadata",
        creationDate: now,
        modificationDate: now,
      });
      // set pdf doc metadata: its ModDate is this save; the rest is the original pdf's
      dstPLibDoc.setModificationDate(now);

      if (this.pdfInfo) {
        // Preserve original metadata
        if (this.pdfInfo.Title) dstPLibDoc.setTitle(this.pdfInfo.Title);
        if (this.pdfInfo.Author) dstPLibDoc.setAuthor(this.pdfInfo.Author);
        if (this.pdfInfo.Subject) dstPLibDoc.setSubject(this.pdfInfo.Subject);
        if (this.pdfInfo.Keywords) dstPLibDoc.setKeywords(
            Array.isArray(this.pdfInfo.Keywords) ? this.pdfInfo.Keywords : this.pdfInfo.Keywords.split(/[,;]\s*/));
        if (this.pdfInfo.Producer) dstPLibDoc.setProducer(this.pdfInfo.Producer);
        if (this.pdfInfo.Creator) dstPLibDoc.setCreator(this.pdfInfo.Creator);
        // The Info's dates are pdf date strings: new Date() can't parse them, and pdf-lib would
        // write the resulting Invalid Date as "D:0NaNNaN...".
        let created = Score.pdfDate(this.pdfInfo.CreationDate);
        if (created) dstPLibDoc.setCreationDate(created);
      } else {
        // New score created from scratch - set Podium metadata
        dstPLibDoc.setCreationDate(new Date(this.created));
        dstPLibDoc.setCreator("Podium vers." + _podiumVersion_);
        dstPLibDoc.setProducer("pdf-lib v1.17.1");
      }
      if (doc) return { doc: dstPLibDoc, json: attachment };
      _shade_.update("Generating Pdf document");
      let bytes = await dstPLibDoc.save({objectsPerTick: 250});
      _shade_.update("PDF Generated");
      return bytes;   
    } 
    finally {
      _shade_.onCancel = null;
      window.cancelPdf = false; // A cancel after pdf-lib's last setTimeout would throw from the app's next one.
    }
  }

  update(props) {
    // Used to update any or all off this.source, this.name, this.path
    // from given object's properties
    Object.assign(this, props);
    if ('name' in props) this.setTitle();
  }

}
window._Score_ = Score;
