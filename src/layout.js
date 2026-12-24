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

import { animate, animMs, ButtonGroup, clamp, clearChildren, css, cssIndex, dataIndex, delay, delayMs, dialog, Drag, getBox, helm, iconSvg, listen, numb, pnToDiv, pnToHtml, ptrMsg, reflow, rotatePoint, Schedule, SliderGroup, toast, unlisten,} from "./common.js";
import { escapeHtml } from "./file.js";
import {ScreenPanel } from "./panel.js";
import { Pg } from "./score.js";
export { Layout, BookLayout, TableLayout, ScrollLayout };
// -skip

// Bookmark colors: 10 hues, all clearly different from each other (CIEDE2000 >= 24)
// and from the pagers' backgrounds in every theme (>= 25: no orange/tan for Light,
// no black/gray for Glass and Dark). Ordered s.t. consecutive colors also differ in
// lightness, which still tells neighbors apart for color-blind users.
let bkColors = [
  "#e52222", "#22c822", "#6a1b9a", "#4fb3ff", "#137a2a", // red, green, purple, sky, dark green
  "#ffffff", "#2264e5", "#f2e600", "#e522e5", "#22e5e5", // white, blue, yellow, magenta, cyan
];

function nextBkColor(pg) {
  // The color for a new bookmark on @pg: the next in rotation that isn't used by
  // either neighboring bookmark (the nearest before and after @pg), so bookmarks
  // next to each other in the pager never match when created.
  let stash = _menu_.rings.score.cells.details.stash;
  let pgs = pg.score.pgs, i = pgs.indexOf(pg); // pg's own score, such as a merge's before it's active.
  let before = pgs.slice(0, i).findLast((p) => p.bookmark)?.bookmark;
  let after = pgs.slice(i + 1).find((p) => p.bookmark)?.bookmark;
  let color;
  do color = bkColors[stash.bkColorIdx++ % bkColors.length];
  while (color == before || color == after); // This ends: of 10 colors, at most 2 are excluded.
  return color;
}

function setPaste(pgs) {
  // Give the Paste cell @pgs (clones, pasted in order), releasing any it held
  let pasteCell = _menu_.rings.page.cells.paste;
  pasteCell.pgs?.forEach((pg) => pg.deflate(true));
  pasteCell.pgs = pgs;
  _menu_.enableCells("page/paste");
}

function setBookmark(pnElm, color) {
  // Show the Table layout page number @pnElm on a ribbon of bookmark @color, or plain when none.
  pnElm.style.setProperty("--bk", color);
  pnElm.style.color = color ? contrastColor(color) : ""; // Without a color, the CSS's black.
  pnElm.classList.toggle("TableLayout__pn--bookmark", !!color);
}

function contrastColor(hex) {
  // Return black or white for readable text on a hex background color (#RGB or #RRGGBB).
  let r, g, b;
  if (hex.length == 4) {
    r = parseInt(hex[1], 16) * 17;
    g = parseInt(hex[2], 16) * 17;
    b = parseInt(hex[3], 16) * 17;
  } else {
    r = parseInt(hex.slice(1, 3), 16);
    g = parseInt(hex.slice(3, 5), 16);
    b = parseInt(hex.slice(5, 7), 16);
  }
  // Relative luminance, as WCAG defines it: of the linear values, not the gamma-encoded ones.
  // See https://www.w3.org/TR/WCAG21/#dfn-relative-luminance
  let lin = (c) => (c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) > 0.179 ? "#000" : "#fff";
}

// The classes Pager and ScrollLayout are used with both horizontal
// and vertical orientations.  We save a lot of code duplication
// by referring to certain properties through constants that
// are defined differently for a given orientation: NORMAL_PROPS
// for horizontal, and ORTH_PROPS for vertical:
let NORMAL_PROPS = {
  WIDTH: "width",
  HEIGHT: "height",
  LEFT: "left",
  RIGHT: "right",
  TOP: "top",
  BOTTOM: "bottom",
  BORDERTOP: "borderTop",
  BORDERBOTTOM: "borderBottom",
  MINWIDTH: "minWidth",
  MINHEIGHT: "minHeight",
  MAXWIDTH: "maxWidth",
  MAXHEIGHT: "maxHeight",
  OFFSETLEFT: "offsetLeft",
  OFFSETTOP: "offsetTop",
  OFFSETWIDTH: "offsetWidth",
  OFFSETHEIGHT: "offsetHeight",
  CLIENTX: "clientX",
  CLIENTY: "clientY",
  INNERWIDTH: "innerWidth",
  INNERHEIGHT: "innerHeight",
  VX: "vX",
  VY: "vY",
  X: "x",
  Y: "y",
};

let ORTHO_PROPS = {
  WIDTH: "height",
  HEIGHT: "width",
  LEFT: "top",
  RIGHT: "bottom",
  TOP: "left",
  BOTTOM: "right",
  BORDERTOP: "borderLeft",
  BORDERBOTTOM: "borderRight",
  MINWIDTH: "minHeight",
  MINHEIGHT: "minWidth",
  MAXWIDTH: "maxHeight",
  MAXHEIGHT: "maxWidth",
  OFFSETLEFT: "offsetTop",
  OFFSETTOP: "offsetLeft",
  OFFSETWIDTH: "offsetHeight",
  OFFSETHEIGHT: "offsetWidth",
  CLIENTX: "clientY",
  CLIENTY: "clientX",
  INNERWIDTH: "innerHeight",
  INNERHEIGHT: "innerWidth",
  VX: "vY",
  VY: "vX",
  X: "y",
  Y: "x",
};

// Following is a simplified equivalent of common::pxToEm used for increased
// efficiency when we know that the object's style.fontSize is 1em:
let toEm = (px) => px / _pxPerEm_ + "em";

class LayoutDestroyed extends Error {
  // Thrown by Layout.whileAlive() when a layout is destroyed while one of its async
  // operations is awaiting something: it unwinds the rest of that now pointless work.
  name = "LayoutDestroyed";
}

// A destroyed layout's abandoned async work is expected, not an error. Operations
// started without a layout awaiting them (event handlers, animation callbacks, ...)
// may therefore end in an unhandled LayoutDestroyed rejection: quietly drop it.
listen(window, "unhandledrejection", (e) => {
  if (e.reason instanceof LayoutDestroyed) e.preventDefault();
});

/**
class Layout
  Layouts manage the layout and display of Scores.

  Class Layout itself is the common superclass for all layouts,
  providing logic for page add, copy, paste, and merge, plus custom
  events fired whenever ui interaction on a layout subclass causes
  the pn to change.

  Podium only supports 1 layout at a time, and the current layout
  if accessed throught the static Layout.activeLayout.
**/

class Layout {
  static borderSize = 0.1; // in em's
  static margin = 1.5 / _smallScreen_; // default margin between layout and viewport
  static activeLayout = null;

  // Guard: true while a cut/copy has mutated the score model but the DOM has not
  // yet been rebuilt (the rebuild happens in build() after the move animation).
  // onDown() bails while this is set so a new gesture can't read stale DOM state.
  // Set in onDown()'s "copy" case (cut falls through to it) and in TableLayout's
  // drag-out cut; always cleared by the build() wrapper below.
  pasting = false;
  destroyed = false;

  static recto =
    // Define the texture/color used as the background 
    // in all layouts.
    "url('data:image/svg+xml;base64," + btoa(`
      <svg width='3em' height='3em' viewBox='0 0 100 100' xmlns='http://www.w3.org/2000/svg'>
        <filter id='paperFilter'>
          <feTurbulence type="fractalNoise" baseFrequency='0.5' 
           result='noise' numOctaves="4" stitchTiles='stitch' seed='42'/>
          <feColorMatrix in='noise' type='saturate' values='0'/>
          <feComponentTransfer>
            <feFuncA type='linear' slope='0.3' intercept='0.5'/>
            </feComponentTransfer>
            <feComposite in2='SourceGraphic' operator='multiply' result='textured'/>
          </filter>  
          <rect width='100%' height='100%' fill='#383838' filter='url(#paperFilter)'/>
        </svg>`) +
      "')";


  static css = css("Layout", `
    .Layout {
      position: absolute;
      box-shadow: var(--layout-shadow);
      border-radius: calc(var(--border-radius) / 2);
      border: 0.025em solid var(--layout-border-color, #222);
      box-sizing: border-box;
      background-image:
        var(--layout-gradient),
        var(--recto)
    }
    .Layout__alert {
      height: 60px !important;
      width: 60px !important;
    }

  `);

  // Toast shown when user tries to navigate before the first or past the last page.
  static pgAlert(which) {
    // The 5-line staff is drawn with a repeating-linear-gradient rather than the
    // SMuFL glyph \ue01a (staff5LinesWide): that glyph has zero advance width, so
    // its ink overflows the inline box \u2014 Blink paints the overflow but iOS/WebKit
    // does not, leaving the staff blank on iOS. The barlines (\ue033/\ue032) have
    // normal width and render fine, so they stay as glyphs.
    // staff geometry (tune by eye in the console): 5 lines, 1.5px thick, 12.5px apart.
    let staff = (top, left, width) =>
      `<div style="position:absolute;top:${top}px;left:${left}px;width:${width}px;height:36.5px;
        background:repeating-linear-gradient(to bottom,currentColor 0 1.5px,transparent 1.5px 8.43px);"></div>`;
    toast(which == "start"
      ? `${staff(23.5, 33, 30)}
         <div style="position:absolute;font:2em/.2 Brava;top:42px;left:33px;">\ue033</div>`
      : `<div translate="no" style="position:absolute;top:5px;left:28px;font:italic bold 0.9em/1 'Times New Roman',serif";>Fine</div>
         ${staff(36.5, 34.5, 24)}
         <div style="position:absolute;font:2em/.4 Brava;left:55px;top:50px;">\ue032</div>`,
      "Layout__alert", 300) ;
  }

  static async open(cell) {
    // Defensive: never NPE on a null @cell. Callers should pass a valid layout
    // cell (use rings.layout.cells[stash.active], not the unreliable
    // activeCell) — this guard is a backstop so a bad caller can't crash here.
    if (!_score_ || !cell) return;
    _shade_.show("Formatting");
    // try/finally guarantees the Shade is released even if a build throws —
    // otherwise an exception between show() and hide() orphans the overlay,
    // leaving the user with a permanent "Formatting" screen.
    try {
      Layout.activeLayout?.destructor();
      _score_.layout = cell.stash;
      if (cell.key == "book") await new BookLayout(_score_, cell).build();
      else if (cell.key == "horizontal" || cell.key == "vertical") await new ScrollLayout(_score_, cell).build();
      else if (cell.key == "table") await new TableLayout(_score_, cell).build();
      _menu_.rings.layout.stash.active = cell.key;
    } finally {
      _shade_.hide();
    }
    if (Layout.activeLayout) ScreenPanel.update(Layout.activeLayout.elm);
    // Tell anyone watching the score that a different layout is now the active one, so they can
    // follow it: the AutoScroll panel drives the active layout, and its speed slider has to show
    // that layout's roll even when the widget is detached and no panel is open (see AutoScroll).
    _body_.dispatchEvent(new CustomEvent("LAYOUT", { detail: { layout: Layout.activeLayout } }));
  }

  constructor(score, cell) {
    Layout.activeLayout = this;
    this.score = score;
    this.cell = cell;
    this.pnListener = listen(_body_, "NUMBERS", (e) => {
      if (e.detail.sender instanceof Layout) return;
      if(e.detail.tag == "pn") this.pgGoTo(_score_.numbers.pn);
      else this.renumber();
    });
    delay(1, () => { // run after subclass constructor
      this.elm.dataset.tag = this.constructor.name; 
      if (cell.gb) this.elm.dataset.gb = cell.gb; // its Guidebook section: see GuidePanel.follow
      this.elm.owner = this ;
    }) ;
  }

  renumber() {
    // score.numbers.<<first || prelim>> changed.
    // Note: overriden by TableLayout as it doesn't use pagers
    this.pagerLeft.build();
    this.pagerRight.build();
  }

  destructor() {
    // Called when layout is about to be replaced by another. Subclasses should call super().
    this.destroyed = true;
    if(!this.score.disposed) this.capturePz(); // remember pan-zoom only for a same-score layout switch
    // A different score's stale pz is cleared at score-load time, before that score's own
    // saved pz is restored: see Score.open. Doing it here would wipe the pz that the load
    // already restored, since this destructor runs after it.
    for(let pg of this.score.pgs) pg.deflate();
    unlisten(this.pnListener);
    this.elm.remove();
  }

  capturePz() {
    // Snapshot the current pan-zoom into cell.stash.pz (which persists with the saved
    // score). Stamped with the viewport so userPz only re-applies it at the same size.
    // Called on a same-score layout switch (destructor) AND before a score save — pz
    // isn't otherwise written until teardown, so a save would miss the current view.
    if (this.score == _score_ && this.elm.classList.contains("pz-set")) {
      let styles = getComputedStyle(this.elm);
      this.cell.stash.pz = { left: styles.left, top: styles.top, fontSize: (parseFloat(styles.fontSize) / _pxPerEm_) + "em", w: innerWidth, h: innerHeight };
    }
  }


  constrain() {
    // Call this when translating the layout on screen to enforce that the layout is
    // always at least partially visible.
    let offset = Math.max(window.innerHeight, window.innerWidth) * .1 ; // 1/10 of window's max dimension always on screen
    let layout = this.elm.firstElementChild ;
    let x = layout.offsetWidth / 2  - offset;
    let y = layout.offsetHeight / 2 - offset;
    if(this.elm.offsetTop < -y)
       this.elm.style.top = -y + "px" ;
    else if(this.elm.offsetTop > y + window.innerHeight)
       this.elm.style.top = y + window.innerHeight + "px" ;
    if(this.elm.offsetLeft < -x)
       this.elm.style.left = -x + "px" ;
    else if(this.elm.offsetLeft > x + window.innerWidth)
       this.elm.style.left = x + window.innerWidth + "px" ;
  }


  userPz() {
    // The user's saved pan-zoom for this layout's cell, but only if it was captured
    // at the current viewport size; otherwise null, so the default fit is used.
    // left/top/fontSize are absolute, so re-applying them at a different window size, on
    // another device or a rotated tablet, could land the score off-screen.
    let pz = this.cell.stash.pz;
    return pz && pz.w == innerWidth && pz.h == innerHeight
      ? { left: pz.left, top: pz.top, fontSize: pz.fontSize }
      : null;
  }

  async whileAlive(promise) {
    // Await @promise on behalf of this layout: if the layout is destroyed meanwhile, throw
    // LayoutDestroyed instead of resuming, so the caller's remaining work (and that of its
    // callers) unwinds. Use it wherever a layout awaits something it doesn't own, e.g. a
    // pg's inflation; awaiting another layout method needs nothing more, as that method
    // throws in turn.
    let result = await promise;
    if (this.destroyed) throw new LayoutDestroyed();
    return result;
  }

  async build(...args) {
    if(this.destroyed) return; // Such as a rebuild requested by an animation that outlived the layout.
    // Wrapper around each layout's doBuild(). Subclasses implement doBuild(); this
    // wrapper guarantees the `pasting` guard is cleared once a (re)build completes,
    // even if doBuild() returns early (e.g. BookLayout.doBuild returns when
    // animated==false) or throws. This is the single, traceable reset point for
    // the guard: every code path that mutates the model then rebuilds passes
    // through here, so the guard can never leave input permanently frozen.
    // A build interrupted by the layout's destruction just ends: callers (e.g.
    // Layout.open) see a normal return, as they did before whileAlive() existed.
    try {
      return await this.doBuild(...args);
    } catch (err) {
      if (!(err instanceof LayoutDestroyed)) throw err;
    } finally {
      this.pasting = false;
      if (!this.destroyed) this.markedChanged();
    }
  }

  markedChanged() {
    _panels_.crop?.surface.update();
  }

  sectionCount(pn) {
    // How many pages a Page ring action (cut, copy, ...) at page @pn acts on: just that page here.
    // TableLayout's Marked view overrides it: there, a thumbnail stands for a whole section.
    return 1;
  }

  cropPgs(pg) {
    // The pages that a crop of @pg is applied to: just @pg here. TableLayout's Marked view
    // overrides it: there, a crop applies to @pg's whole section.
    return [pg];
  }

  cropTarget(pn = _score_.numbers.pn) {
    // The page the Crop panel should crop: page @pn (by default, the current page) if it's
    // shown, else null. (A page can be cropped only while it's on screen.)
    let pg = this.score.pgs[pn - 1];
    return pg && this.shows(pg) ? pg : null;
  }

  async cropStep(pn, by) {
    // For the Crop panel's back and forward buttons: bring the page @by pages from page @pn on
    // screen, and return it. If it isn't shown already, page there the way this layout normally
    // pages (e.g. by its snap); if that still doesn't show it, go to it directly. Stepping past
    // either end of the score shows the layout's start/end alert instead.
    if (pn + by < 1 || pn + by > this.score.pgs.length) Layout.pgAlert(by < 0 ? "start" : "end");
    pn = clamp(pn + by, 1, this.score.pgs.length);
    let settled = async () => { for (let t = 0; t < 40 && this.inOp; t++) await new Promise((res) => delayMs(50, res)); };
    if (!this.cropTarget(pn)) await this.pgOpen(by < 0 ? "prev" : "next").then(settled);
    if (!this.cropTarget(pn)) await this.pgGoTo(pn).then(settled);
    return this.score.pgs[pn - 1];
  }

  shows(pg) {
    // Whether @pg is visible: its element is in the document, and at least partly inside the window.
    // Book and Scroll have their own versions.
    if (!pg.elm?.isConnected) return false;
    let r = getBox(pg.elm);
    return r.width > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  }

  markInserted(score, pn, count, force) {
    // After @count pages are inserted at @pn in @score: in Table's Marked view (or with @force), make
    // them a section of their own, and keep the section after them separate too. A section starts
    // at a bookmark, so bookmark the first inserted page and the page after them, unless they
    // already are, or are page 1 (which always starts a section).
    if (!this.marked && !force) return;
    for (let pg of [score.pgs[pn - 1], score.pgs[pn - 1 + count]])
      if (pg && score.pnOf(pg) > 1) pg.bookmark ||= nextBkColor(pg);
  }

  pgCutBuild(cutPn) {
    // Rebuild after pg @cutPn was cut from the score. Subclasses can animate the change.
    return this.build(false);
  }

  doBuild() {
    // Subclasses override: (re) build the ui: called on initial
    // display, and any time the layout needs to be updated, due to screen size
    // change, re-orientation, or request to jump to specific page.
  }

  static pgSnapshot(pg, box) {
    // @return a canvas showing pg (its pdf, overlaid by its fabric objects),
    //   sized for display at @box's size.
    let dpr = window.devicePixelRatio || 1;
    let w = Math.max(1, Math.round(box.width * dpr)), h = Math.max(1, Math.round(box.height * dpr));
    let snap = helm(`<canvas width="${w}" height="${h}"></canvas>`);
    let ctx = snap.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, w, h);
    if(pg.mozCanvas) ctx.drawImage(pg.mozCanvas, 0, 0, w, h);
    if(pg.inflated) // Otherwise pg is still rendering in the background, and a blank page will do.
      ctx.drawImage(pg.canvas.toCanvasElement(w / pg.canvas.getWidth()), 0, 0, w, h);
    return snap;
  }

  async animateToCell(pg, srcBox, clone, cell, layoutKey, after=null, onStart=null) {
    // Simulate the given pg "Moving" to a menu cell will shrinking to viusally represent
    // copying or deleting. The pg (or the cloned pg) is removed from the dom when the
    // animation completes.
    // @pg the pg to animate
    // @clone when true, animate a copy of pg (a snapshot, or in table layout, a copy
    //   of its thumbnail)...the pg itself is untouched.
    // @cell the menu cell to animate the pg to
    // @layoutKey when == "table", then were actually animating a thumbnail: its
    //    has slightly different logic.
    // @after option function to run after animation completes and pg (or cloned pg)
    //    has been removed from the dom
    // @onStart optional function to run as the pg (or its copy) starts moving, e.g. to
    //    rebuild the layout beneath a snapshot of a cut pg.
    if(!srcBox) { // nothing on-screen to animate
      if(onStart) onStart();
      if(after) after();
      return;
    }
    let dstBox = getBox(dataIndex("tag", cell.elm).cellIcon);
    if(clone && layoutKey != "table") {
      // Fly a flat snapshot of the pg: it can start instantly, exactly over the pg,
      // without touching the pg (or the layout) itself.
      let snap = Layout.pgSnapshot(pg, srcBox);
      Object.assign(snap.style, { position: "fixed", pointerEvents: "none", zIndex: _zTop_ + 1,
        left: srcBox.x + "px", top: srcBox.y + "px", width: srcBox.width + "px", height: srcBox.height + "px",
        transformOrigin: "0 0" });
      _body_.append(snap);
      // Let the full-size snapshot paint before the transition starts: painting a fresh,
      // pg-sized canvas can take a few frames, which would otherwise eat the start of
      // the transition, so the user never sees it at full size, i.e. as a copy of the pg.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      let dx = dstBox.x + dstBox.width/2 - srcBox.x, dy = dstBox.y + dstBox.height/2 - srcBox.y;
      // transform (vs. left/top/width/height) animates on the compositor, without re-layout.
      // Ease-in: linger near full size, then accelerate into the cell.
      numb(snap, _gsgs_);
      animate(snap, null, { transform: `translate(${dx}px, ${dy}px) scale(0)` },
        `transform ${_gsgs_}ms cubic-bezier(0.55, 0, 0.75, 0.2)`, () => {
          snap.remove();
          if(after) after();
        });
      if(onStart) onStart();
      return;
    }
    let elm = pg.elm;
    if(layoutKey == "table") {
       elm = pg.thumbElm;
       if(clone) {
         let tmp = elm.cloneNode(false);
         elm.parentElement.append(tmp); // add clone to dom, fixing its location for upcoming getBox
         elm = tmp;
      }
    }
    _body_.append(elm);
    let css = elm.style.cssText; 
    numb(elm, _gsgs_);
    animate(elm, 
     { left: srcBox.x + "px", top: srcBox.y + "px", zIndex:_zTop_+ 1 },
     { left: dstBox.x + dstBox.width/2 + "px", top: dstBox.y + dstBox.height/2 +  "px", fontSize: 0},
      `all ${_gsgs_}ms`, () => { 
         elm.remove();
         elm.style.cssText = css; //restore styles so if/when a deletion is undone
         if(after) after();
      });       
    if(onStart) onStart();
  };

  async onDown(e) {
    // Subclasses should call this at the beginning of their own onDown function:
    // the convention for the mouseDown || touchDown || pointerDown event handler.
    // If this method returns true, they should not continue processing the event:
    // instead, it will be processed by this method.
    // @param e event, the subclass event handler event argument
    // @return boolean, true if this method handles this event and the subclass
    //   should not process it further.
    // Don't start a new gesture while a cut/copy mutation+rebuild is in flight:
    // the score model has been mutated but the DOM hasn't been rebuilt yet, so the
    // DOM state a new gesture would read is stale. Cleared by the build() wrapper.
    if (this.pasting) return true;
    let ae = document.activeElement;
    if(ae && (ae.tagName == "INPUT" || ae.tagName == "TEXTAREA")) ae.blur();
    if (e.ctrlKey || !e.isPrimary) return true;
    // When magnify cell is active, update magnifier and suppress layout events:
    if (_menu_.magnifier?.active) {
      let pg = e.target.pg || e.target.closest(".canvas-container")?.pg;
      if (pg) {
        e.taken = true ;
        let updateMag = (ev) => {
          if (!pg.elm) return; // pg can be released/recycled mid-gesture
          let box = pg.elm.getBoundingClientRect();
          // Calculate position as fraction of displayed size (0 to 1)
          let fracX = (ev.clientX - box.left) / box.width;
          let fracY = (ev.clientY - box.top) / box.height;
          _menu_.magnifier.panel?.updateMagnifier(fracX, fracY, pg);
        };
        updateMag(e);
        // Track pointer movement for drag
        let moveListener = listen(this.elm, "pointermove", updateMag);
        listen(this.elm, "pointerup", () => {
          unlisten(moveListener);
          _menu_.autoOff.run();
        }, { once: true });
      }
      return true;
    }
    // When there is an active cell in the ink ring, then we're editing a page,
    // so don't allow the layout code to run:
    if (_menu_.activeRing?.key == "ink" && _menu_.activeRing?.activeCell) return true;

    if (_menu_.activeRing?.key == "page") { // Execute page ring's active cell action

      let pageCell = _menu_.activeRing.activeCell;
      if (!pageCell) return false;
      e.taken = true;
      let pageKey = pageCell.key;
      let layoutKey = Layout.activeLayout.cell.key;
      let pasteCell = _menu_.rings.page.cells.paste;
      let pg, pn;
      let score = this.score;
      // The add/paste/import/merge ops insert before page when event is in left (or top) half of e.target,
      // and after page when clicked in right (or bottom) half. We use left/right for
      // for most layouts, but VerticalLayout uses top/bottom. 
      pg = e.target.pg || e.target.closest(".canvas-container")?.pg;
      if (!pg) return true;
      // for animation, get pg.elm's  (or pg.thumbElm's) location before cut/clone/build
      let srcBox = layoutKey == "table" ? (pg.thumbElm ? getBox(pg.thumbElm) : null)
         : pg.elm ? getBox(pg.elm) : null ; 
      pn = score.pnOf(pg);
      // The pages acted on: pg, or in Table's Marked view its whole section. Inserted pages go
      // before or after all of them.
      let count = this.sectionCount(pn), section = score.pgs.slice(pn - 1, pn - 1 + count);
      if (["add", "paste", "import", "merge"].includes(pageKey)) {
        let box = getBox(e.target);
        if (layoutKey == "vertical" && e.clientY - box.top > box.height / 2) pn += count;
        else if (e.clientX - box.x > box.width / 2) pn += count;
      }
      _menu_.autoOff.run();

      switch (pageKey) {

        // add, delete to/from current score
        case "add": {
          // here we "fabric"ate a new pg and add it to the score
          let stash = _menu_.rings.page.cells.add.stash;
          let alpha = parseInt(stash.alpha * 255).toString(16);
          while (alpha.length < 2) alpha = "0" + alpha;
          let pg = new Pg(score, stash.Width, stash.Height, null, null, stash.rgb + alpha);
          await score.pgAdd(pg, pn);
          this.markInserted(score, pn, 1);
          _score_.numbers.pn = pn; 
          _body_.dispatchEvent(new CustomEvent("NUMBERS", { detail: {sender:this} }));
          if(layoutKey == "table") {
            // for table layout, inflate and generate thumbnail. This will prevent
            // the "Build page:" dialog from appearing, which is too brief to read.
            await pg.inflate() ; 
            await pg.getThumbElm() ;
          }
          this.build(false);
          break;
        }

        case "cut": {
          if(this.score.pgs.length == count) {  // a score must keep at least one page
            toast(count == 1 ? "Can't cut last page." : "Can't cut last section.");
            break;
          }
          score.pgCut(pn, true, count);
          if (count > 1) toast(`Cut ${count} pages`);
          let current = _score_.numbers.pn;
          if(current >= pn && current < pn + count) // deleting active pg?
            _score_.numbers.pn = Math.max(1, pn - 1) // choose different one
          else if(pn < current) // active pg must decrement
            _score_.numbers.pn -= count;
          // The pages are cut from the score, and the current page number adjusted, but the
          // layout on screen still shows them until build(), run during the animation, rebuilds
          // it. Block new gestures until then.
          this.pasting = true;
          let cloning = Promise.all(section.map((pg) => pg.clone(true))); // clone captures pg's state synchronously, before any rebuild.
          if(layoutKey == "table")
            await this.animateToCell(pg, srcBox, false, pasteCell, layoutKey, () => this.build(false));
          else // as with copy, fly a snapshot, but rebuild the layout (sans pg) beneath it as it flies
            await this.animateToCell(pg, srcBox, true, pasteCell, layoutKey, null, () => this.pgCutBuild(pn));
          setPaste(await cloning);
          break;
        }

        case "copy": {
          // Copying leaves the score, and so the layout, untouched: only a clone of
          // the pg flies to the paste cell.
          // Start the animation first: cloning (which renders the pdf) would delay it.
          let cloning = Promise.all(section.map((pg) => pg.clone(true)));
          await this.animateToCell(pg, srcBox, true, _menu_.rings.page.cells.paste, layoutKey);
          setPaste(await cloning);
          break;
        }

        case "paste": {
          let pastePgs = pasteCell.pgs;
          score.pgAdd(pastePgs, pn);
          this.markInserted(score, pn, pastePgs.length);
          // The elms, not the pgs: a book layout may deflate a pg during the clone.
          let pasteElms = pastePgs.map((pg) => pg.thumbElm || pg.elm).filter((elm) => elm);
          pasteElms.forEach((elm) => elm.style.opacity = 0);
          pasteCell.pgs = await Promise.all(pastePgs.map((pg) => pg.clone(true))); // clone pgs for any subsequent paste
          pasteElms.forEach((elm) => animate(elm, null, { opacity: 1 },
            `opacity cubic-bezier( 0.99, 0.05, 0.82, 0.35 ) ${_gs_}ms`));
          await this.build(false); 
          await this.pgGoTo(pn);;
          break;
        }

        case "export": { 
          // copy to _podPb_
          _shade_.show("Copying...", 250);
          await _podPb_.pgCopy(section.map((pg) => score.pnOf(pg)));
          _shade_.hide();
          await this.animateToCell(pg, srcBox, true, _menu_.rings.page.cells.import,layoutKey); 
          break;
        }

        case "import":
        case "merge": {
          // splice an entire pdf (Import: the shared buffer's) directly into the current score at pn
          let mergeCell = _menu_.rings.page.cells[pageKey], verb = pageKey == "merge" ? "Merge" : "Import";
          if (pageKey == "import") {
            let pbScore = await _podPb_.getScore(), pgKnt = pbScore.pgs.length;
            mergeCell.pdfData = await pbScore.toPdf();
            mergeCell.range = { from: 1, to: pgKnt, pgKnt, numbers: { prelim: 0, first: 1 }, name: "Shared buffer" };
          }
          if (!mergeCell.pdfData) break;
          let pdfData = mergeCell.pdfData;
          let wasLocked = mergeCell.locked;
          // The pages to merge, kept while the cell is armed (so they're the same for each page tapped)
          let range = mergeCell.range ?? { from: 1, to: Infinity }, pgKnt = range.pgKnt;
          // The file's name goes on its own line, bold, and italic as in other dialogs, and the page
          // number is bold, as in the sliders.
          let name = `<i${pageKey == "merge" ? ' translate="no"' : ""} style="display:block;max-width:16em;margin:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-right:.15em;font-weight:600">${escapeHtml(range.name ?? "PDF")}</i>`;
          let at = `${pn > score.pnOf(pg) ? "after" : "before"} page <b style="font-weight:600">${pnToHtml(pn > score.pnOf(pg) ? pn - 1 : pn)}</b>`;
          let dlg = dialog(`${verb}:${name}${at}<br>(restarts undo history)<div class="dialog__sliders"><div></div></div>`,
            { [verb]: { svg: verb == "Merge" ? "Merge" : "Import Page" }, Cancel: { svg: "Cancel" } },
            async (_e, _prop, tag, args) => {
              args.close(); // Close it before the Shade shows, since a modal dialog would hide the Shade.
              if (tag == verb) {
                let { from, to } = range;
                _shade_.show(verb == "Merge" ? "Merging..." : "Importing...", 50);
                _menu_.busy = true;
                _menu_.activateCell(null);
                try {
                  let mergedScore = await _score_.bindScore(pdfData, pn, from, to, mergeCell.stash.ink);
                  // bookmark the first merged page (unless it came with one)
                  let first = mergedScore.pgs[pn - 1];
                  if (mergeCell.stash.mark) first.bookmark ||= nextBkColor(first);
                  this.markInserted(mergedScore, pn, mergedScore.pgs.length - _score_.pgs.length, mergeCell.stash.mark);
                  await mergedScore.activate();
                } finally {
                  _shade_.hide();
                }
                // activate() leaves score ring active; restore page ring with merge
                // cell active so the user can tap another page without re-loading.
                _menu_.activateRing(_menu_.rings.page);
                mergeCell.pdfData = pdfData;
                _menu_.activateCell(mergeCell);
                _menu_.busy = false;
                if (wasLocked) {
                  mergeCell.locked = true;
                  mergeCell.elm.classList.add("Menu__cell-locked");
                  _menu_.autoOff.cancel();
                } else {
                  _menu_.autoOff.run(4000 + _gs_ * 3.5);
                }
              }
            });
          // The range, then the settings (Mark bookmarks the first merged page, Ink keeps the merged
          // pages' annotations), then, below a line, the actions (as in Print's panel: see panel.js)
          let { mark, ink } = mergeCell.stash, sliders = dlg.msg.lastChild.firstChild;
          let settings = new ButtonGroup({ Mark: mark, Ink: ink },
            { Mark: { svg: "Mark", onOff: true }, Ink: { svg: "Ink", onOff: true } },
            (_e, _prop, tag, args) => mergeCell.stash[tag.toLowerCase()] = args[tag]).elm;
          settings.classList.add("dialog__settings");
          dlg.msg.append(settings);
          if (pgKnt > 1) sliders.replaceWith(new SliderGroup(range, {
            // Numbered as in the pdf's score: see checkMergePdf in file.js.
            from: { min: 1, max: pgKnt, msg: (_tag, value) => "From: " + pnToHtml(value, range.numbers), col: 1 },
            to: { min: 1, max: pgKnt, msg: (_tag, value) => "To: " + pnToHtml(value, range.numbers), col: 2 },
          }, (_e, tag, _value, group) => {
            // The moved slider stops at the other one: From can't pass To, nor To From, as in Print's
            // panel.
            if (range.from > range.to) range[tag] = range[tag == "from" ? "to" : "from"];
            group.refresh();
          }).elm);
          break;
        }

        case "flatten": {
          dialog(`Confirm: Flatten all annotations on ${count == 1 ? "this page" : `these ${count} pages`}?<br>(cannot be undone)`,
            { Flatten: { svg: "Flatten" }, Cancel: { svg: "Cancel" } },
            async (_e, _prop, tag, args) => {
              args.close();
              if(tag == "Flatten") for (let pg of section) {
                await pg.inflate(false, false); // A section's other pgs may not be inflated.
                pg.flattenObjects();
              }
            });
          break;
        }
      }

      // case "undo" note: handled entirely in menu.js
      // case "numbers" note: handled entirely in menu.js

      if (score.pgs.length == 1) {
        // Don't allow cut when only 1 pg left
        _menu_.activateCell(null);
        _menu_.enableCells("page/cut", false);
      }

      return true;
    }
    return false;
  }

  cancelNav() {}

  async pgOpen(how) {
    // Subclasses override with logic to open page, where @how is one
    // of "next","prev","first","last".
    // Ignore rapid page turn requests while operation is in progress
    if (this.inOp) return;

    let bookmarks = []; // ascending pns (1-based)
    this.score.pgs.forEach((pg, i) => {
      if (pg.bookmark) bookmarks.push(i + 1);
    });
    let current = _score_.numbers.pn, pn;
    switch (how) {
      case "next":  pn = bookmarks.find((x) => x > current); break;
      case "prev":  pn = bookmarks.findLast((x) => x < current); break;
      case "first": pn = bookmarks[0]; break;
      case "last":  pn = bookmarks.at(-1); break;
    }
    // No mark that way: do nothing, as paging does at the first and last page. (No
    // wrapping: a stray press on stage mustn't jump to the other end of the score.)
    if (!pn) return;
    await this.pgGoTo(pn);
  }

  pgGoTo(pn) {
    // Subclasses override with logic to display given page number, and post it
    // (pnPost) once they do: callers rely on pgGoTo for that, not on a return value.
  }

  pnPost(pn, force = false) {
    // Subclasses call this whenever the layout changes the page number.
    // It will stash the pn and fire a NUMBERS event.
    // @param pn 1-based
    // @param force post pn even if it hasn't changed
    if (!_score_?.numbers) return; // stale flip callback can land mid score-swap (_score_ null or pre-init)
    if (_score_.numbers.pn != pn || force) {
      _score_.numbers.pn = pn;
      _body_.dispatchEvent(new CustomEvent("NUMBERS", { detail: {sender:this} }));
    }
  }

  centerLT(otherStyles = {}) {
    // Compute {left,top} style coords that, when applied to this.elm, will center this.elm's firstChild,
    // *but* enforce that it's top left is at least Layout.margin px from viewport's top left corner.
    // @param otherStyles object defining other styles to include in the return
    let box = getBox(this.elm.firstElementChild);
    let winMid = { x: innerWidth / 2, y: innerHeight / 2 };
    return Object.assign(
      { left: (winMid.x - box.width / 2 < Layout.margin ? box.width / 2 + Layout.margin : winMid.x) + "px",
        top: (winMid.y - box.height / 2 < Layout.margin ? box.height / 2 + Layout.margin : winMid.y) + "px" },
      otherStyles);
  }

  toCenter() {
    // Center the Layout, but ensure that its top left corner
    // is at least Layout.margin pixels away from the viewport's
    // top left corner
    let elm = this.elm;
    let layout = elm.firstElementChild;
    let icon = dataIndex("tag", this.cell.elm).cellIcon;
    let iconBox = getBox(icon);
    let layoutBox = getBox(layout);
    numb(elm, _gs_);
    animate(elm, 
     { left: iconBox.x + iconBox.width / 2 + "px",
       top: iconBox.y + iconBox.height / 2 + "px",
       fontSize: 0,
     },
     { left: layoutBox.width > innerWidth + Layout.margin * 2 ? Layout.margin + "px" : innerWidth / 2 + "px",
       top: layoutBox.height > innerWidth + Layout.margin * 2 ? Layout.margin + "px" : innerHeight / 2 + "px",
       fontSize:elm.style.fontSize,
     },
     `all ${_gs_}ms`);
  }
}

/**
class BookLayout
    Imitate a physical book, with animated page flips.
**/

class BookLayout extends Layout {
  static bindingColor =  "#8B4513";
  static css = css(
    "BookLayout",
    `  
          .BookLayout__spine {
            position:absolute;
            left:50%;
            width: 0;
            height:0;
            z-index: 1;
           }
          .BookLayout__spine::before, .BookLayout__spine::after {
            content: '';
            position: absolute;
            left: 50%;
            transform: translateX(-50%);
            width: var(--stitch-w, 0.8em);
            height: 0.1em;
            background: radial-gradient(circle, #fff8 45%, transparent 45%);
            background-size: 0.12em 0.1em;
            background-repeat: repeat-x;
          }
          .BookLayout__spine::before { top: -0.2em; }
          .BookLayout__spine::after  { top: calc(var(--pg-h) + 0.1em); }
          .BookLayout__binding {
             height:100%; 
             width:1em;
             left:calc(50% - .5em);
             position:absolute;
             pointer-events: none;
             background: linear-gradient(to right,
               #fff  0%,  
               #6004  4%,
               #6008  8%,
               #6224  47%,
               #6114  50%,
               #6224  53%,
               #5008  90%,
               #0004  93%,
               #eee4  100% 
             ),linear-gradient(160deg,
               #fff0 0%,
               #6444 100%
             );
             mix-blend-mode: multiply;
             opacity: 0.4;
          }
         .BookLayout__slot {
            position:absolute;
            overflow: hidden;
          }
          /* iOS/WebKit drops the paint of a page revealed by a flip until
             pointerup. The slot's transform is churned by the flip animation, so
             promote the page bitmap itself (which the flip never touches) to a
             stable own compositing layer so it stays rasterized. Bounded: only a
             handful of slots are mounted at once. */
          .BookLayout__slot .canvas-container {
            transform: translateZ(0);
          }
          .BookLayout__shadow {
            position:absolute;
            height: 125%; /* extra is clipped off */
            pointer-events: none;
          }
          .BookLayout__castShadow {
            position:absolute;
            pointer-events: none;
            overflow: hidden; /* clip the path to the page box (the curl can overhang) like the slot does; the CSS drop-shadow still spills past */
          }
       `
  );

  /*
     Ascii art of BookLayout's dom hierachy. Optional left/right pagers not shown.


                                          elm (pz)
                                            |
                                          book
                                          /  \
                                  binding   spine 
                                           /     \     
                                          /       shadow  
                              _________________________________
                           /     /      /      \      \      \ 
        page "slots":     A     B       C      D      E      F 
                          |     |       |      |      |      |   
    dynamically added:  pg.elm pg.elm pg.elm pg.elm pg.elm pg.elm

  */

  elm = helm(`
    <div data-tag="BookLayout" class="pz">
      <div data-tag="layout" class="Layout" style="overflow:visible">
        <div data-tag="binding" class="BookLayout__binding"></div>
        <div data-tag="spine" class="BookLayout__spine">
          <div data-slot="A" class="BookLayout__slot"></div>
          <div data-slot="B" class="BookLayout__slot"></div>
          <div data-slot="C" class="BookLayout__slot"></div>
          <div data-slot="D" class="BookLayout__slot"></div>
          <div data-slot="E" class="BookLayout__slot"></div>
          <div data-slot="F" class="BookLayout__slot"></div>
          <div data-tag="shadow" class="BookLayout__shadow"></div>
          <svg data-tag="castShadow" class="BookLayout__castShadow"><path fill="#fff"></path></svg>
        </div>
      </div>
     </div>
  `);

  // pn0 is the 1-based page number of Page elm to mount on slot[0] slot.
  // All page numbering is relative to this, so slot[1].elm's page number
  // is slot[0]'s + 1, etc.  pn0 can be 0 or negative: this just means
  // there is no physical page there.  For example,   when open at first
  // page (no page on left) or last page (no page on right).  When a
  // book is open at its first page, pn0 will be -2, and  the first
  // slot that has a child Page elm will be slot[3].
  pn0 = -2;
  inOp = false;
  animId = 0; // prevent multiple pgFlip.animator() threads
  flipFrame = null;
  // Changing pages (pgGoTo, pgShift) mounts pages into the slots, awaiting each page's render. Two
  // changes at once would mount into the same slots in turn, each unmounting what the other had
  // just mounted, and could leave the book with no pages at all: say, a page-turn key pressed, or
  // a cut's rebuild, while the book is still mounting its first spread. So they run one at a time,
  // in the order they're asked for (see serially), and the last one asked for wins: goTo counts
  // pgGoTo calls, and one that a newer call has superseded does nothing when its turn comes. Nor
  // does the pgShift that ends a superseded call's flip.
  goTo = 0;
  queue = Promise.resolve();

  constructor(score, cell) {
    super(score, cell);
    Object.assign(this, dataIndex("tag", this.elm));
    this.elm.cell = cell;
    _body_.append(this.elm);
    this.pointerListener = listen(this.elm, "pointerdown", this.onDown.bind(this));

    // The slot elements are referred to by array indexing:
    // slot 2 is always the facing page on the left, while
    // slot 3 is always the facing page on the right. When
    // a page flips, we circularly rotate the slot divs
    // by assigning this.slot to one of the this.slots members.
    let s = {};
    Object.assign(s, dataIndex("slot", this.layout));
    this.slotArrays = [
      [s.A, s.B, s.C, s.D, s.E, s.F], // unshifted
      [s.C, s.D, s.E, s.F, s.A, s.B], // left shifted by 2
      [s.E, s.F, s.A, s.B, s.C, s.D], // right shifted by 2
    ];
    this.slotArraysIndex = 0;
    this.slots = this.slotArrays[this.slotArraysIndex];

    // Create left/right pager instances:
    // left page number is always even (0 at pg 1: no page on the left side)
    this.pagerLeft = new Pager("left", (numbers) => numbers.pn & ~1);
    this.layout.append(this.pagerLeft.elm);
    // right page number is always odd (past the last page: no page on the right side)
    this.pagerRight = new Pager("right", (numbers) => Math.min(numbers.pn, this.score.pgs.length) | 1);
    this.pagerLeft.elm.style.left = this.pagerRight.elm.style.right = 0;
  }

  destructor() {
    this.animId++; // invalidate an animation even if its callback is already queued
    cancelAnimationFrame(this.flipFrame);
    this.flipFrame = null;
    this.closeFunc = null;
    this.inOp = false;
    unlisten(this.navMv, this.navUp);
    this.navMv = this.navUp = null;
    super.destructor();
    this.pagerLeft?.destructor();
    this.pagerRight?.destructor();
    unlisten(this.pointerListener);
  }

  async doBuild(animated=true) {
    Object.assign(this, this.cell.stash);
    this.pn0 = -2;
    let { fit, score } = this;
    fit = fit.toLowerCase();

    // Layout scroll g((eo)metry) in units of css pixels
    let g = this.cell.geo = (this.cell.geo || {});
    // top/bottom gap and left/right gap, for a border-radius of .8em
    g.tbGap = .2 * _pxPerEm_; 
    g.borderPx = 0.025 * _pxPerEm_ * 2; // top+bottom border included in box-sizing:border-box height
    g.lrGap = this.pnShow ? 0: g.tbGap ;
    // Pager always occupies its own strip (hidden or not), lrGap=0 when pager is present.
    // Hidden pager gets Layout.margin width — narrow but non-overlapping with pages.
    g.pagerWidth = this.pnShow ? Pager.width : Layout.margin;
    g.pgCount = this.score.pgs.length;
    let spineT = Math.min(g.pgCount / 100, 1);
    g.bindingWidth = (0.5 + spineT) * _pxPerEm_;

    if (fit == "none") {
      g.pgWidth = score.maxWidth;
      g.pgHeight = score.maxHeight;
      g.bookWidth = g.lrGap + g.pagerWidth + g.pgWidth + g.pgWidth + g.pagerWidth + g.lrGap;
      g.bookHeight = g.tbGap + g.pgHeight + g.tbGap + g.borderPx;
    }

    if (fit == "auto" || fit == "width") {
      g.bookWidth = innerWidth - Layout.margin - Layout.margin;
      g.pgWidth = (g.bookWidth - g.pagerWidth - g.lrGap - g.lrGap - g.pagerWidth) / 2;
      g.pgHeight = Math.floor(g.pgWidth * (score.maxHeight / score.maxWidth));
      g.bookHeight = g.tbGap + g.pgHeight + g.tbGap + g.borderPx;

      if(fit == "auto") {
        // Check if layout will fit entirely within window. If not, recalculate with fit = HEIGHT;
        fit = "width"; // assume width
        // if either dimension doesn't fit window, change fit to HEIGHT;
        let layoutWidth = Math.round(Layout.margin * 2 + (g.pgWidth + g.lrGap) * 2 + g.pagerWidth * 2);
        if(layoutWidth > innerWidth)
          fit = "height";
        else {
          let layoutHeight = Math.round(Layout.margin * 2 + g.pgHeight + g.tbGap * 2 + g.borderPx);
          if(layoutHeight > innerHeight) fit = "height";
        }
      }
    }

    if (fit == "height") {
      g.bookHeight = innerHeight - Layout.margin - Layout.margin;
      g.pgHeight = g.bookHeight - g.tbGap - g.tbGap - g.borderPx;
      g.pgWidth = Math.floor(g.pgHeight * (score.maxWidth / score.maxHeight));
      g.bookWidth = g.lrGap + g.pagerWidth + g.pgWidth + g.pgWidth + g.pagerWidth + g.lrGap;
    }
    g.zoom = g.pgWidth / score.maxWidth;

    // this.elm must have its fontsize *style* set in em's, initially 1, but 
    // can be changed by user pan/zoom. A non-animated rebuild (e.g. after a
    // cut/paste/undo) keeps the user's zoom, as it keeps their pan (left/top).
    if (animated || !this.elm.style.fontSize.endsWith("em")) this.elm.style.fontSize = "1em";
       
    //
    // Use g(eo(metry)) to set size of all elements in em's
    //

    // book
    Object.assign(this.layout.style, {
      height: toEm(g.bookHeight),
      // Note that book's width is set by adding pagerWidth in px, then subtracting pagerWidth in em's.
      // Initially, they are equal, so contribute nothing, but if/when the book is resized through em change,
      // their difference will account for delta between the pagers, which don't scale, and
      // the book itself, which does.
      width: `calc(${toEm(g.bookWidth)} + ${g.pagerWidth * 2}px - ${toEm(g.pagerWidth * 2)})`,
    });

    // binding width scales with page count (saturates at 100 pages)
    this.binding.style.width = toEm(g.bindingWidth);
    this.binding.style.left = `calc(50% - ${toEm(g.bindingWidth / 2)})`;

    // spine...slots attach here. --stitch-w and --pg-h drive ::before/::after dot strips.
    this.spine.style.top = toEm(g.tbGap);
    this.spine.style.setProperty('--stitch-w', toEm(g.bindingWidth * 0.8));
    this.spine.style.setProperty('--pg-h', toEm(g.pgHeight));

    // shadow...creates shadow effect across the flipping page
    g.shadowWidth = g.pgWidth / _pxPerEm_;
    this.shadow.style.width = toEm(g.shadowWidth);
    this.shadow.remove(); // initially not visible
    this.castShadow.remove();

    // slots
    for (let slot of this.slots) {
      slot.style.width = toEm(g.pgWidth);
      slot.style.height = toEm(g.pgHeight);
    }
    this.layoutSlots();

    // pagers
    this.layout.append(this.pagerLeft.elm);
    this.layout.append(this.pagerRight.elm);
    let pagerHidden = !this.pnShow;
    this.pagerLeft.setHidden(pagerHidden, Layout.margin);
    this.pagerRight.setHidden(pagerHidden, Layout.margin);
    this.pagerLeft.build();
    this.pagerRight.build();
    // No page flip while the layout flies out of its cell: the two together stutter.
    this.pgGoTo(_score_.numbers.pn, !animated);
    if(!animated) return;

    // 
    // set layout's screen position 
    //
    let iconBox = getBox(dataIndex("tag", this.cell.elm).cellIcon);

    let pz = this.userPz();
    numb(this.elm, _gs_);
    if(pz)  // custom user-set size/position
      animate(this.elm, { left:iconBox.x + iconBox.width / 2 + "px", top:iconBox.y + iconBox.height / 2 + "px", fontSize: 0}, pz, `all ${_gs_}ms`);
    else animate(this.elm,
       {left:iconBox.x + iconBox.width / 2 + "px", top:iconBox.y + iconBox.height / 2 + "px", fontSize: 0},
       this.centerLT({ fontSize: "1em"}),
      `all ${_gs_}ms`);
  }

  async onDown(e) {
    if (this.inOp && this.closeFunc) {
      // This block runs when a pointer event is received while a sequence of
      // pgFlip's animator calls is still running running from previous page flip,
      // i.e. user is turning pages faster than they are flipping closed.
      this.animId++;
      await this.whileAlive(this.closeFunc());
      this.closeFunc = null;
      this.inOp = false; 
      // Re-dispatch to whatever is under the pointer now: nothing, if the point is
      // outside the viewport (elementFromPoint returns null there).
      let target = document.elementFromPoint(e.clientX, e.clientY);
      if (!target) return;
      return this.onDown({
        isPrimary: true,
        target,
        clientX: e.clientX,
        clientY: e.clientY,
        pointerId: e.pointerId,
        timeStamp: performance.now(),
      });
    }

    if (await this.whileAlive(super.onDown(e))) return;

    // if empty slot or pager, ignore
    if (e.target.dataset.slot) return; // empty slot
    if (e.target.closest(".Pager")) return;
    let { pgWidth, pgHeight } = this.cell.geo;
    let advancing;
    // When target is slot[3] (right side), we're advancing toward end of book
    // In this case, if slot[4] has no children, there's no page to advance to,
    // so just return. Its as if last page was "glued" to the book.
    // When target is slot[2] (left side), we're flipping toward beginning.
    let slot = e.target.closest(".BookLayout__slot");
    if (slot === this.slots[3] && this.slots[4].children.length > 0) advancing = true;
    else if (slot === this.slots[2]) advancing = false;
    else 
    { e.taken = true ;
      return Layout.pgAlert("end");
    }
    this.inOp = true;
    this.elm.setPointerCapture(e.pointerId);
    let spineBox = getBox(this.spine);

    this.navX = e.clientX - spineBox.x;
    this.navY = e.clientY - spineBox.y;
    this.navAdvancing = advancing;
    this.pgFlip(advancing ? pgWidth : -pgWidth, pgHeight / 2, this.navX, this.navY, advancing);

    let drag = new Drag(e, { minVelocity:0.75 });

    this.navMv = listen(this.elm, "pointermove", (emv) => {
      this.navX = emv.clientX - spineBox.x;
      this.navY = emv.clientY - spineBox.y;
      this.pgMove(this.navX, this.navY, advancing);
      drag.mv(emv) ;
    });

    this.navUp = listen(
      this.elm,
      "pointerup",
      async (eup) =>  {
        this.navUp = null;
        unlisten(this.navMv);
        this.navMv = null;
        let x = eup.clientX - spineBox.x;
        let y = eup.clientY - spineBox.y;
        let flipping = (advancing && x <= 0) || (!advancing && x > 0);
        drag.up(eup) ;
        // A jab (a short, quick drag) always flips the page over. A fling decides by its direction:
        // leftward flips the right-hand page, rightward the left-hand one, and a fling the other
        // way lets the page fall back to where it was (a "flop"). Without either, the page flips
        // if it was let go past the spine.
        if(drag.jab) flipping = true ;
        else if(drag.vX) flipping = advancing == (drag.vX < 0) ;
        if(drag.vX) drag.boost(1.5, 2) ;
        let toX = flipping ? (advancing ? -pgWidth : pgWidth) : advancing ? pgWidth : -pgWidth;
        // animate the flip (or flop)
        let goTo = this.goTo; // (A pgGoTo made during the flip supersedes its shift: see goTo.)
        this.closeFunc = async () => {
          if (flipping) await this.pgShift(advancing, true, goTo);
          else this.layoutSlots();
        };
        this.pgFlip(x, y, toX, pgHeight / 2, advancing, this.closeFunc, drag.vX);
      },
      { once: true }
    );
  }

  cancelNav() {
    if (!this.navMv) return;
    unlisten(this.navMv);
    this.navMv = null;
    let { pgWidth, pgHeight } = this.cell.geo;
    let toX = this.navAdvancing ? pgWidth : -pgWidth;
    this.closeFunc = () => this.layoutSlots();
    this.pgFlip(this.navX, this.navY, toX, pgHeight / 2, this.navAdvancing, this.closeFunc, null);
  }

  pgFlip(x, y, toX, toY, advancing, func=null, pace=null) {
    cancelAnimationFrame(this.flipFrame);
    // pace in msec/flip. if null, value from stash (which is in msec/flip) is used,
    // otherwise abs(pace) is used.
    let pgWidth = this.cell.geo.pgWidth;                                                          
    let pxPerFlip = pgWidth * 2;
    let msecPerFlip = pace == null ? this.cell.stash.pace : pxPerFlip * (1/ Math.abs(pace)) ; 
    let startFlip  = advancing ? (pgWidth - x)   / pxPerFlip : (x   + pgWidth) / pxPerFlip;           
    let targetFlip = advancing ? (pgWidth - toX)  / pxPerFlip : (toX + pgWidth) / pxPerFlip;          
    let duration = animMs(Math.abs(targetFlip - startFlip) * msecPerFlip);
    this.inOp = true;                                                                             
    let start = performance.now();                                                                
    let easedStart  = startFlip  * startFlip  * (3 - 2 * startFlip);                            
    let easedTarget = targetFlip * targetFlip  * (3 - 2 * targetFlip); // 0 for flop, 1 for flip
    let animId = ++this.animId;                                                                   
    let animate = (now) => {
      if (animId != this.animId) return;  // cancelled (by a newer flip, or by the destructor)
      this.flipFrame = null;
      let t = duration ? Math.min((now - start) / duration, 1) : 1;
      let flip = startFlip + (targetFlip - startFlip) * t;
      let easedFlip = flip * flip * (3 - 2 * flip);                                               
      let progress = t >= 1 ? 1 : (easedFlip - easedStart) / (easedTarget - easedStart);          
      this.pgMove(x + (toX - x) * progress, y + (toY - y) * progress, advancing);
      if (t >= 1) { if (func) func(); this.inOp = false; }                                        
      else this.flipFrame = requestAnimationFrame(animate);
    }                                                                                             
    animate(start);                                                                             
  }      

  async pgMount(pn, slot, nonblocking=true) {
    // First, remove all children of this.slots[slot]. When
    // that child is a Page elm, return it to the score.
    for (let child of [...this.slots[slot].children]) {
      child.remove();
      if (child.pg) this.score.pgUnuse(child.pg);
    }
    // mount the given pg (1-based page number) on the given
    // slot (an index into this.slots)
    let pg = await this.whileAlive(this.score.pgUse(pn, nonblocking));
    if (pg) {
      pg.setZoom(this.cell.geo.zoom);
      this.slots[slot].append(pg.elm);
    }
  }

  pgResetSlots() {
    // Reset all slot styling that may have been set by pgMove during animation
    for (let slot of this.slots) {
      slot.style.transform = "";
      slot.style.transformOrigin = "";
      slot.style.left = "";
      slot.style.zIndex = "";
      slot.style.filter = "";
      // Reset clip paths on children
      for (let child of slot.children) {
        if (child.firstChild) child.firstChild.style.clipPath = "";
      }
    }
  }

  pgMove(x, y, advancing) {
    //  pgMove implements part of the page-changing animation:
    //  @x x offset of cursor from left side of page it touches...can be negative
    //  @y y offset of cursor from page top
    //  @advancing when true: the page in slot 3 is pulled to the left,
    //   so advancing toward end of book. This page is the "leader", while
    //   slot 4 is the "follower".
    let { shadow, castShadow } = this;
    let { pgWidth, pgHeight, shadowWidth } = this.cell.geo;
    let zoom = parseFloat(this.elm.style.fontSize);
    pgWidth *= zoom;
    pgHeight *= zoom;
    shadowWidth *= zoom;
    x = clamp(x, -pgWidth, pgWidth);
    y = clamp(y, 0, pgHeight);

    if (advancing) {
      let leader = this.slots[3];
      let follower = this.slots[4];
      follower.style.zIndex = 2;
      shadow.style.background = "radial-gradient(ellipse at right, #0000004c 0%, #0000001a 50%, transparent 70%)";
      let xFactor = (x + pgWidth) / (pgWidth + pgWidth); // x contrib to rotation, decreases right to left
      let yFactor = (y / pgHeight - 0.5) * 2; // [-1,1];  // y contrib to rotation, 0 at middle, max at top/bottom
      let pullingAngle = (Math.PI / 2) * xFactor * yFactor; // angle of pull relative to spine: positive means clockwise
      let pullingEdgeWidth = (pgWidth - x) / 2; // width of pulling edge at page top (when pullingAngle <= 0) or bottom (pullingAngle > 0).
      let pulledAngle; // angle of pulled (i.e. the "fold" in the page) relative to spine
      let pulledEdgeWidth; // width of pulled edge at page bottom (when pullingAngle <= 0) or top (pullingAngle > 0).
      if (pullingAngle <= 0) {
        // pulling right->left from top half of page
        let ll = rotatePoint(x, pgHeight, x + pullingEdgeWidth, 0, pullingAngle);
        pulledEdgeWidth = pullingAngle ? (pgHeight - ll.y) / Math.sin(pullingAngle) : pullingEdgeWidth;
        pulledAngle = -Math.atan((pullingEdgeWidth - pulledEdgeWidth) / pgHeight);
        if (leader.firstChild) leader.firstChild.style.clipPath = `path("M${pgWidth - pullingEdgeWidth} 0H0V${pgHeight}H${pgWidth - pulledEdgeWidth}Z")`;
        follower.style.transformOrigin = `${pullingEdgeWidth}px 0`;
        if (follower.firstChild) follower.firstChild.style.clipPath = `path("M${pullingEdgeWidth} 0H0V${pgHeight}H${pulledEdgeWidth}Z")`;
        shadow.style.bottom = "unset";
        shadow.style.top = "0";
        shadow.style.transformOrigin = "top right";
      } else {
        // pulling right->left from bottom half of page
        let ul = rotatePoint(x, 0, x + pullingEdgeWidth, pgHeight, pullingAngle);
        pulledEdgeWidth = -ul.y / Math.sin(pullingAngle);
        pulledAngle = Math.atan((pullingEdgeWidth - pulledEdgeWidth) / pgHeight);
        if (leader.firstChild) leader.firstChild.style.clipPath = `path("M${pgWidth - pulledEdgeWidth} 0H0V${pgHeight}H${pgWidth - pullingEdgeWidth}Z")`;
        follower.style.transformOrigin = `${pullingEdgeWidth}px ${pgHeight}px`;
        if (follower.firstChild) follower.firstChild.style.clipPath = `path("M${pulledEdgeWidth} 0H0V${pgHeight}H${pullingEdgeWidth}Z")`;
        shadow.style.top = "unset";
        shadow.style.bottom = "0";
        shadow.style.transformOrigin = "bottom right";
      }
      follower.style.left = x + "px";
      follower.style.transform = `rotate(${pullingAngle}rad)`;
      follower.append(shadow);
      shadow.style.left = "unset";

      let alpha = Math.min((x + pgWidth) / shadowWidth, 1);
      // CAST SHADOW — keeps the *real* feathered drop-shadow on iOS. The page
      // itself can't be filtered (its clip-path descendant makes WebKit drop the
      // shadow), so this <svg> caster carries the curl as an opaque <path> (no
      // clip-path anywhere), takes the drop-shadow, and sits *behind* the opaque
      // page so only its shadow shows. Same look as the old follower.filter on
      // Blink/Gecko; iOS is the bet — verify on device.
      this.spine.append(castShadow);
      Object.assign(castShadow.style, {
        width: pgWidth + "px",
        height: pgHeight + "px",
        top: "0",
        right: "unset",
        left: follower.style.left,
        transformOrigin: follower.style.transformOrigin,
        transform: follower.style.transform,   // coincident with the page
        zIndex: 1,                             // behind the page (follower z=2)
        // iOS SEAM FIX: a single large blur (the old 1.5em / 1em terms) gets
        // tiled by Core Animation at ~512 device-px and blurs each tile in
        // isolation, producing the hard light->dark seam ~halfway down the page.
        // So keep every blur radius SMALL (<=0.5em, confirmed seam-free) and get
        // the shadow's REACH from larger offsets instead (offsets just translate,
        // they don't make the blur kernel cross a tile). A ramp of offset shadows
        // at decreasing distance fakes the old soft falloff; the final 0-offset
        // halo gives direction-independent coverage so BOTH the curl and the
        // leading edge are shaded regardless of advancing/receding.
        filter: `drop-shadow(rgba(0, 0, 0, ${alpha * 0.08}) 2.4em 1.2em 0.45em)
          drop-shadow(rgba(0, 0, 0, ${alpha * 0.10}) 1.6em 0.8em 0.4em)
          drop-shadow(rgba(0, 0, 0, ${alpha * 0.12}) 0.9em 0.45em 0.4em)
          drop-shadow(rgba(0, 0, 0, ${alpha * 0.13}) 0.35em 0.18em 0.3em)
          drop-shadow(rgba(0, 0, 0, ${alpha * 0.07}) 0 0 0.5em)`,
      });
      castShadow.setAttribute("viewBox", `0 0 ${pgWidth} ${pgHeight}`);
      castShadow.firstElementChild.setAttribute("d", follower.firstChild ? follower.firstChild.style.clipPath.replace(/^path\(["']?|["']?\)$/g, "") : "");
      shadow.style.opacity = alpha;
      shadow.style.right = pgWidth - pullingEdgeWidth + "px";
      shadow.style.transform = `rotate(${pulledAngle - pullingAngle}rad)`;
    } else {
      let leader = this.slots[2];
      let follower = this.slots[1];
      follower.style.zIndex = 1;
      shadow.style.background = "radial-gradient(ellipse at left, #0000001a 0%, #0000000d 50%, transparent 70%)";
      let xFactor = 1 - (x + pgWidth) / (pgWidth + pgWidth); // x contrib to rotation, decreases left to right
      let yFactor = (y / pgHeight - 0.5) * 2; // [-1,1];
      let pullingAngle = -(Math.PI / 2) * xFactor * yFactor;
      let pullingEdgeWidth = (pgWidth + x) / 2;
      let pulledEdgeWidth;
      let pulledAngle;
      if (pullingAngle >= 0) {
        // pulling left->right from top half of page
        let lr = rotatePoint(x, pgHeight, x - pullingEdgeWidth, 0, pullingAngle);
        pulledEdgeWidth = pullingAngle ? (lr.y - pgHeight) / Math.sin(pullingAngle) : pullingEdgeWidth;
        pulledAngle = Math.atan((pullingEdgeWidth - pulledEdgeWidth) / pgHeight);
        if (leader.firstChild) leader.firstChild.style.clipPath = `path("M${pullingEdgeWidth} 0H${pgWidth}V${pgHeight}H${pulledEdgeWidth}Z")`;
        follower.style.transformOrigin = `${pgWidth - pullingEdgeWidth}px 0`;
        if (follower.firstChild) follower.firstChild.style.clipPath = `path("M${pgWidth - pullingEdgeWidth} 0H${pgWidth + 1}V${pgHeight}h${-pulledEdgeWidth}Z")`;
        shadow.style.bottom = "unset";
        shadow.style.top = "0";
        shadow.style.transformOrigin = "top left";
      } else {
        // pulling left->right from top half of page
        follower.style.zIndex = 2;
        let ur = rotatePoint(x, 0, x - pullingEdgeWidth, pgHeight, pullingAngle);
        pulledEdgeWidth = ur.y / Math.sin(pullingAngle);
        pulledAngle = -Math.atan((pullingEdgeWidth - pulledEdgeWidth) / pgHeight);
        if (leader.firstChild) leader.firstChild.style.clipPath = `path("M${pulledEdgeWidth} 0H${pgWidth}V${pgHeight}H${pullingEdgeWidth}Z")`;
        follower.style.transformOrigin = `${pgWidth - pullingEdgeWidth}px ${pgHeight}px`;
        if (follower.firstChild) follower.firstChild.style.clipPath = `path("M${pgWidth - pulledEdgeWidth} 0H${pgWidth}V${pgHeight}h${-pullingEdgeWidth}Z")`;
        shadow.style.top = "unset";
        shadow.style.bottom = "0";
        shadow.style.transformOrigin = "bottom left";
      }
      follower.style.left = x - pgWidth + "px";
      follower.style.transform = `rotate(${pullingAngle}rad)`;
      follower.append(shadow);
      shadow.style.right = "unset";
      let alpha = Math.min((pgWidth - x) / shadowWidth, 1);
      // CAST SHADOW — see the note above in the advancing branch.
      this.spine.append(castShadow);
      Object.assign(castShadow.style, {
        width: pgWidth + "px",
        height: pgHeight + "px",
        top: "0",
        right: "unset",
        left: follower.style.left,
        transformOrigin: follower.style.transformOrigin,
        transform: follower.style.transform,   // coincident with the page
        zIndex: 0,                             // behind the page
        // iOS SEAM FIX: a single large blur (the old 1.5em / 1em terms) gets
        // tiled by Core Animation at ~512 device-px and blurs each tile in
        // isolation, producing the hard light->dark seam ~halfway down the page.
        // So keep every blur radius SMALL (<=0.5em, confirmed seam-free) and get
        // the shadow's REACH from larger offsets instead (offsets just translate,
        // they don't make the blur kernel cross a tile). A ramp of offset shadows
        // at decreasing distance fakes the old soft falloff; the final 0-offset
        // halo gives direction-independent coverage so BOTH the curl and the
        // leading edge are shaded regardless of advancing/receding.
        filter: `drop-shadow(rgba(0, 0, 0, ${alpha * 0.08}) 2.4em 1.2em 0.45em)
          drop-shadow(rgba(0, 0, 0, ${alpha * 0.10}) 1.6em 0.8em 0.4em)
          drop-shadow(rgba(0, 0, 0, ${alpha * 0.12}) 0.9em 0.45em 0.4em)
          drop-shadow(rgba(0, 0, 0, ${alpha * 0.13}) 0.35em 0.18em 0.3em)
          drop-shadow(rgba(0, 0, 0, ${alpha * 0.07}) 0 0 0.5em)`,
      });
      castShadow.setAttribute("viewBox", `0 0 ${pgWidth} ${pgHeight}`);
      castShadow.firstElementChild.setAttribute("d", follower.firstChild ? follower.firstChild.style.clipPath.replace(/^path\(["']?|["']?\)$/g, "") : "");
      shadow.style.opacity = alpha;
      shadow.style.left = pgWidth - pullingEdgeWidth + "px";
      shadow.style.transform = `rotate(${pulledAngle - pullingAngle}rad)`;
    }
  }

  async pgOpen(how, bookMarks) {
    if (bookMarks) return super.pgOpen(how);
    // Ignore rapid page turn requests while animation is in progress
    if (this.inOp) return;

    // flip the page forward to next *pair* of pages
    let pn = parseInt(_score_.numbers.pn);
    let inc = 2; // Always turn by 2 pages (one spread) for consistent page turns
    let pgCount = this.score.pgs.length;

    switch (how) {
      case "next":
        // Don't wrap - stop at end
        if (pn + inc > pgCount) return;
        pn += inc;
        break;
      case "prev":
        // Don't wrap - stop at beginning
        if (pn - inc <= 0) return;
        pn -= inc;
        break;
      case "first":
        pn = 1;
        break;
      case "last":
        pn = Number.MAX_SAFE_INTEGER;
        break;
    }

    // Clamp to valid range
    pn = clamp(pn, 1, pgCount);
    await this.pgGoTo(pn);
  }

  serially(fn) {
    // Run async @fn once every page change asked for before it has finished (see goTo).
    // @return a promise of what @fn returns
    let run = this.queue.then(fn);
    this.queue = run.catch(() => {}); // A failed change mustn't stop the ones after it.
    return run;
  }

  async pgShift(advancing, post = true, goTo = this.goTo) {
    // After a full pg flip, the pg's roles will no longer
    // be correct, i.e. the 2 visible pages will no longer
    // be pgC and pgD.  Re-assign the pg instance variables
    // and tags to correct their roles by circularly shifting
    // them left (advancing) or right (when not advancing) 2 positions.
    // This frees up 2 pages, and requires loading 2 pages.
    // @goTo the pgGoTo call (see goTo) current when the flip began: if a newer one has been made
    //   since, it has mounted the pages it shows itself, so this shift is skipped.
    return this.serially(() => goTo == this.goTo && this.pgShiftAux(advancing, post));
  }

  async pgShiftAux(advancing, post) {
    // pgShift's body, run when it's this shift's turn
    if (advancing) {
      this.pn0 += 2;
      // left circular shift slots
      this.slotArraysIndex = (this.slotArraysIndex + 1) % 3;
      this.slots = this.slotArrays[this.slotArraysIndex];
      // mount pgs in slots 4 and 5
      await this.pgMount(this.pn0 + 4, 4);
      await this.pgMount(this.pn0 + 5, 5);
    } else {
      this.pn0 -= 2;
      // right circular shift slots
      this.slotArraysIndex = (this.slotArraysIndex + 2) % 3;
      this.slots = this.slotArrays[this.slotArraysIndex];
      // mount pgs in slots 0 and 1
      await this.pgMount(this.pn0, 0);
      await this.pgMount(this.pn0 + 1, 1);
    }
    this.layoutSlots();
    if (post) this.pnPost(Math.min(this.pn0 + 3, this.score.pgs.length));
  }

  shows(pg) {
    // Whether @pg is visible: a Book keeps six slots, of which slots 2 and 3 are the open
    // spread. The others hold the pages either side of it, ready for a flip but out of sight.
    return !!pg.elm && (this.slots[2].contains(pg.elm) || this.slots[3].contains(pg.elm));
  }

  async pgGoTo(pn, animated = true) {
    // Show page @pn's spread.
    // @animated false to show it without flipping a page to it
    // Page changes run one at a time, and a newer pgGoTo supersedes this one (see goTo).
    let goTo = ++this.goTo;
    return this.serially(() => goTo == this.goTo && this.pgGoToAux(pn, animated, goTo));
  }

  async pgGoToAux(pn, animated, goTo) {
    // pgGoTo's body, run when it's this call's turn
    pn = clamp(pn, 1, this.score.pgs.length);
    let pn0 = pn - (pn & 0x01 ? 3 : 2);
    this.pgResetSlots();
    if (!animated) {
      // Mount the pgs just where a flip (and its pgShift) would have left them:
      // slot i holds pg pn0 + i, the visible spread (slots 2, 3) first.
      cancelAnimationFrame(this.flipFrame);
      this.animId++; // Drops a flip in flight, and the pgShift it would end with.
      this.inOp = false;
      this.pn0 = pn0;
      // The spread is shown only once both its pgs are mounted, and then fades in:
      // one page appearing and then the other reads as loading, which a flip used to cover.
      let spread = [this.slots[2], this.slots[3]];
      for (let slot of spread) Object.assign(slot.style, { transition: "none", opacity: 0 });
      let fadeMs = animMs(250), fade = "";
      try {
        for (let [slot, nonblocking] of [[2, false], [3, false], [0, true], [1, true], [4, true], [5, true]])
          await this.pgMount(pn0 + slot, slot, nonblocking);
        // The fade starts only after layoutSlots: it re-appends the slots, which would cancel a
        // transition already under way.
        this.layoutSlots();
        reflow();
        fade = `opacity ${fadeMs}ms ease-out`;
      } finally {
        for (let slot of spread) Object.assign(slot.style, { transition: fade, opacity: "" });
      }
      // Clean up by timer, not transitionend: a slot re-appended mid-fade never gets one.
      delayMs(fadeMs + 50, () => { for (let slot of spread) slot.style.transition = ""; });
      this.pnPost(pn, true);
      return;
    }
    let advancing = pn - 2 > this.pn0;
    if(pn == 1) advancing = false; // can't advance into 1st page
    // [pn, slot, nonblocking] of each pg to mount, in order
    let mounts = advancing
      ? [[pn0+2, 4, false], [pn0+3, 5, false], [pn0,   2, true], [pn0+1, 3, true]]
      : [[pn0+2, 0, false], [pn0+3, 1, false], [pn0+4, 2, true], [pn0+5, 3, true]];
    for (let [mountPn, slot, nonblocking] of mounts) await this.pgMount(mountPn, slot, nonblocking);
    this.pn0 = advancing ? pn0 - 2 : pn0 + 2;
    let {pgWidth, pgHeight} = this.cell.geo;
    if (advancing) this.pgFlip(pgWidth, 0, -pgWidth, pgHeight / 2, true,
			       async () => await this.pgShift(true, false, goTo));
    else this.pgFlip(-pgWidth, pgHeight, pgWidth, pgHeight / 2, false,
		     async() => await this.pgShift(false, false, goTo));
    this.pnPost(pn, true);
  }

  layoutSlots() {
    // Rearrange the slots with respect to the spine. Called by init,
    // called after a page is flipped, and called when current page changed by api.
    // Note the visit order is 0,1,2,5,4,3, so that slots 2,3 are on top of div stack:
    // like this:
    //        2 3
    //        1 4
    //        0 5
    for (let i of [0, 1, 2]) this.slots[i].style.left = "unset";
    for (let i of [0, 1, 2]) this.slots[i].style.right = ".5px"; // nudged left so adjacent pages dont blend
    for (let i of [5, 4, 3]) this.slots[i].style.right = "unset";
    for (let i of [5, 4, 3]) this.slots[i].style.left = ".5px"; // nudged right ...
    for (let i of [0, 1, 2, 5, 4, 3]) {
      let slot = this.slots[i];
      slot.style.transformOrigin = "unset";
      slot.style.transform = "unset";
      slot.style.zIndex = 0;
      slot.style.filter = "unset";
      if (slot.firstChild) slot.firstChild.style.clipPath = "unset";
      this.spine.append(slot);
    }
    this.shadow.remove();
    this.castShadow.remove();
  }

}

/**
class ScrollLayout
  A ScrollLayout shows a Score's pages as a continuous sequence,
  either horizontally or vertically. User interaction allows
  scrolling to "snap" to page boundaries.
   
  Implentation note: to prevent code duplication between horizontal
  and vertical scrolllayout, the code is written to show horizontal
  scrolling only, but the values of variables shown in all caps will
  have "flipped" values during vertical scrolling. For example, the
  WIDTH variable contains the value "width" for horizontal
  scrolling, and the value "height" for vertical scrolling.
**/


class ScrollLayout extends Layout {
  // Define svg for "back" of scroll, i.e. visible on the left/right scrollers
  static verso = "url('data:image/svg+xml;base64," + btoa(`
  <!-- leather-worn-amber.svg -->
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <defs>
      <filter id="leatherWear" color-interpolation-filters="sRGB">
        <!-- large organic grain pattern -->
        <feTurbulence type="fractalNoise"
          baseFrequency="0.23" numOctaves="3" seed="8"
          stitchTiles="stitch" result="noise"/>
        <feColorMatrix in="noise" type="matrix"
          values="1.7 0 0 0 0
                  0 1.7 0 0 0
                  0 0 1.7 0 0
                  0 0 0 1 0" result="contrast"/>
        <feDiffuseLighting in="contrast"
          surfaceScale="2.8" diffuseConstant="1.15"
          lighting-color="#f0f0f0" result="lit">
          <feDistantLight azimuth="230" elevation="55"/>
        </feDiffuseLighting>
        <feBlend in="contrast" in2="lit" mode="multiply" result="grain"/>
      </filter>
    </defs>
    <rect width="128" height="128" fill="#585858"/>
    <!-- texture overlay -->
    <rect width="128" height="128" filter="url(#leatherWear)" opacity="0.32"/>
  </svg>
  `) +  "')";

  static css = css(
    "ScrollLayout",
    `   .ScrollLayout__frame {
          position:absolute;
          overflow: hidden;
        }
        .ScrollLayout__sash {
          position: relative;
          pointer-events: auto;
        }
        /* iOS/WebKit drops the paint of a page scrolled/snapped into view until
           pointerup. Promote each page bitmap to its own stable compositing layer
           so it stays rasterized. Bounded: the sash only holds a window of
           2*pgShow+1 (min 4) pages. (Same fix as BookLayout.) */
        .ScrollLayout__sash .canvas-container {
          transform: translateZ(0);
        }
        .ScrollLayout__roll {
          position:absolute;
          z-index:10;
          filter:drop-shadow(0 .2em .35em #0005);
          overflow:hidden;
        }
        .ScrollLayout__roll-shadow {
          position:relative;
          height:100%;
        }
        .ScrollLayout__roll::after {
          content:"";
          position:absolute;
        } 
        .ScrollLayout-texture {
          position:absolute;
          height:100%;
          background-image: 
            linear-gradient(to right, #0000 35% , #ccc2 50%, #0000 65% ),
            var(--verso)
        } 
   `
  );

  /**
     ascii art for the ScrollLayout's dom hierachy. left/right pagers
     are optional: when present, they are children of leftRoll/rightRoll.

                                      elm (pz)
                                       |
                                     scroll
                                    /  |   \
                 -----------leftRoll frame  rightRoll-----------
                /              /       |      \                 \
     leftRollShadow leftRollPattern    |     rightRollPattern rightRollShadow
                                     sash 
                                    / ... \  
     dynamically added:        g.elm ....  pg.elm
   **/

  elm = helm(`
    <div data-tag="ScrollLayout" class="pz">
      <div data-tag="layout" class="Layout" style="border:none;">
        <div data-tag="leftRoll" class="ScrollLayout__roll">
          <div data-tag="leftRollPattern" class="ScrollLayout-texture"></div>
          <div data-tag="leftRollShadow" class="ScrollLayout__roll-shadow"></div>
        </div>
        <div data-tag="frame" class="ScrollLayout__frame">
           <div data-tag="sash" class="ScrollLayout__sash"></div>
        </div>
        <div data-tag="rightRoll" class="ScrollLayout__roll">
          <div data-tag="rightRollPattern" class="ScrollLayout-texture"></div>
          <div data-tag="rightRollShadow" class="ScrollLayout__roll-shadow"><div>
        </div>
      </div>
    </div>`);

  sashStart = 0;
  sashLimit = 0;
  frameWidth = 0;
  currentX = 0;
  currentY = 0;
  snapIndex = 0; // integer count of snap steps from origin
  snapStep = 1;  // effective pgSnap after snapMap (fractional or integer; 0 = free scroll)
  rollOn = false;   // the automatic scroll is running
  rollAnimId = 0;   // bumped to stop the roll: a tick whose id no longer matches does nothing
  rollWas = false;  // the roll was running when a drag paused it: resume once the snap settles
  rollPn = 0;       // pn the sash was last mounted and posted for, so the roll only remounts on a change
  rollLast = 0;     // performance.now() of the previous tick

  constructor(score, cell) {
    super(score, cell);
    Object.assign(this, dataIndex("tag", this.elm));
    this.elm.cell = cell;
    _body_.append(this.elm);
    this.pointerListener = listen(this.elm, ["pointerdown"], this.onDown.bind(this));

    this.props = cell.key == "horizontal" ? NORMAL_PROPS : ORTHO_PROPS;
    this.elm.dataset.scrollOrient = cell.key == "horizontal" ? "h" : "v";

    // Create left/right (top/bottom) pager instances:
    this.pagerLeft = new Pager(this.props.LEFT, () => this.snapPns()[0]);
    Object.assign(this.pagerLeft.elm.style, {
      left: 0,
      zIndex: 20,
    });
    // dragging the right pager picks the rightmost page: the layout's pn is the leftmost
    this.pagerRight = new Pager(this.props.RIGHT, () => this.snapPns()[1],
      (pn) => pn - this.cell.geo.pgShow + 1);
    Object.assign(this.pagerRight.elm.style, {
      right: 0,
      zIndex: 20,
    });
    this.leftRollShadow.style.background = this.rightRollShadow.style.background =
      `linear-gradient(to ${this.cell.key == "horizontal" ? "right" : "bottom"}, #666b 0, #0000 50%, #8888 100%)`;
    this.pagerLeft.rolled = this.pagerRight.rolled = true; // bookmarks curl around the rollers
  }

  destructor() {
    super.destructor();
    this.commitAnimId++; // Stops a page slide in flight (see pgCommit).
    this.rollStop(); // Stops the automatic scroll (see rollStart).
    this.pagerLeft.destructor();
    this.pagerRight.destructor();
    unlisten(this.pointerListener);
  }

  async doBuild(animated=true) {
    this.animated = animated;
    // A rebuild recomputes the geometry and repositions the sash, so the roll's frame of
    // reference is about to change underneath it. Stop it; the panel's button goes with it.
    this.rollStop();
    Object.assign(this, this.cell.stash);
    let { fit, gap, pgSnap, sash, score, pgShow } = this;
    let { LEFT, RIGHT, TOP, WIDTH, HEIGHT, MAXWIDTH, MAXHEIGHT, INNERWIDTH, INNERHEIGHT } = this.props;
    fit = fit.toLowerCase();
    clearChildren(sash);
    // Layout scroll g((eo)metry) in units of css pixels, and "as if"
    // this is a horizontal scroll, though the values assigned to
    // this.props can effectively make this vertical by swapping
    // property names.
    let g = (this.cell.geo = this.cell.geo || {scroll: {},sash: {},pg: {}});
    gap /= 100; // gap % as fraction


    g.rollGirth = this.pnShow ? Pager.width : Layout.margin;
    g.pgCount = this.score.pgs.length;
    g.pgShow = Math.min(pgShow, g.pgCount); // g.pgShow must be <= total page count
    g.pgSnap = Math.min(pgSnap, g.pgCount); // g.pgSnap must be <= total page count

    if (fit == "none") {
      g.pg[WIDTH] = score[MAXWIDTH];
      g.gap = gap * g.pg[WIDTH];
      g.pg[HEIGHT] = score[MAXHEIGHT];
      g.scroll[WIDTH] = g.rollGirth + g.gap + (g.pg[WIDTH] + g.gap) * g.pgShow + g.rollGirth;
      g.scroll[HEIGHT] = g.gap + g.pg[HEIGHT] + g.gap;
    } 

    if (fit == "auto" || fit == WIDTH) {
      g.scroll[WIDTH] = window[INNERWIDTH] - Layout.margin - Layout.margin;
      g.pg[WIDTH] = ((g.scroll[WIDTH] - g.rollGirth - g.rollGirth) / g.pgShow) / (1 + gap + gap/g.pgShow);
      g.gap = gap * g.pg[WIDTH];
      g.pg[HEIGHT] = Math.floor(g.pg[WIDTH] * (score[MAXHEIGHT] / score[MAXWIDTH]));
      g.scroll[HEIGHT] = g.gap + g.pg[HEIGHT] + g.gap;

      if(fit == "auto") {
        // Check if layout will fit entirely within window. If not, recalculate with fit = HEIGHT;
        fit = WIDTH; // assume width
        // if either dimension doesn't fit window, change fit to HEIGHT;
        let layoutWidth = Math.round(Layout.margin * 2 + (g.pg[WIDTH] + g.gap) * g.pgShow + g.gap + g.rollGirth * 2);
        if(layoutWidth > window[INNERWIDTH])
          fit = HEIGHT;
        else {
          let layoutHeight = Math.round(Layout.margin * 2 + g.pg[HEIGHT] + g.gap * 2);
          if(layoutHeight > window[INNERHEIGHT]) fit = HEIGHT;          
        } 
      }
    }

    if (fit == HEIGHT) {
      g.scroll[HEIGHT] = window[INNERHEIGHT] - Layout.margin - Layout.margin;
      g.pg[HEIGHT] = g.scroll[HEIGHT] / (1 + gap + gap);
      g.gap = gap * g.pg[HEIGHT];

      g.pg[WIDTH] = g.pg[HEIGHT] * score[MAXWIDTH] / score[MAXHEIGHT];
      g.scroll[WIDTH] = g.rollGirth + g.gap + (g.gap + g.pg[WIDTH]) * g.pgShow + g.rollGirth;
    } 

    g.sash[WIDTH] = (g.pg[WIDTH] + g.gap) * g.pgCount + g.gap;
    // We round sashLimit because we want to compare it to event[CLIENTX], which is always int, see this.onDown()
    g.sashLimit = Math.round(-g.sash[WIDTH] + g.pgShow * (g.pg[WIDTH] + g.gap) + g.gap);
    g.zoom = g.pg[WIDTH] / score[MAXWIDTH];

    // this.elm must have its fontsize *style* set in em's: initially 1, but changeable by user pan/zoom.
    // A non-animated rebuild (e.g. after a cut/paste/undo) keeps the user's zoom, as it keeps their pan (left/top).
    if (animated || !this.elm.style.fontSize.endsWith("em")) this.elm.style.fontSize = "1em";
       
    //
    // Use g(eo(metry)) to set size of all elements in em's
    //

    // scroll
    Object.assign(this.layout.style, {
      [HEIGHT]: toEm(g.scroll[HEIGHT]),
      // Not that scroll's WIDTH is set by adding rollGirth in px, then subtracting rollGirth in em's.
      // Initially, they are equal, so contribute nothing, but if/when the scroll is resized through em change,
      // their difference will account for delta between the pagers, which don't scale, and
      // the scroll, which does.
      [WIDTH]: `calc(${toEm(g.scroll[WIDTH])} + ${g.rollGirth * 2}px - ${toEm(g.rollGirth * 2)})`,
    });

    // frame
    Object.assign(this.frame.style, {
      [HEIGHT]: "100%",
      [WIDTH]: `calc(100% - ${g.rollGirth * 2}px`,
      [LEFT]: g.rollGirth + "px",
      [TOP]: 0,
    });

    // sash — clear any residual transition; LEFT is set by pgGoTo below
    this.sash.style.transition = "unset";
    Object.assign(this.sash.style, {
      [HEIGHT]: "100%",
      [WIDTH]: toEm(g.sash[WIDTH]),
      [TOP]: 0,
    });

    // left/right roll position/size, plus drop shadow "caps" on top/bottom
    for (let roll of [this.leftRoll, this.rightRoll])
      Object.assign(roll.style, {
        [HEIGHT]: "100%",
        [WIDTH]: g.rollGirth + "px",
        [roll === this.leftRoll ? LEFT : RIGHT]: 0,
        [TOP]: 0,
       
        // box shadow adds caps on top & bottom or rolls — color via --roll-cap-color CSS var
      });

    // left/right roll pattern: simulated rolled-up portion of scroll
    for (let style of [this.leftRollPattern.style, this.rightRollPattern.style])
      Object.assign(style, {
        [HEIGHT]: "100%",
        [WIDTH]: "200%", 
      });

    this.leftRoll.append(this.pagerLeft.elm);
    this.rightRoll.append(this.pagerRight.elm);
    let pagerHidden = !this.pnShow;
    this.pagerLeft.setHidden(pagerHidden, Layout.margin);
    this.pagerRight.setHidden(pagerHidden, Layout.margin);
    this.pagerLeft.build();
    this.pagerRight.build();

    let pn = parseInt(_score_.numbers.pn);
    if (animated) {
      // Fly out of the cell to the center, or to the user's pan-zoom, for a 1-page score too.
      let iconBox = getBox(dataIndex("tag", this.cell.elm).cellIcon);
      numb(this.elm, _gs_);
      animate(this.elm,
        { left:iconBox.x + iconBox.width / 2 + "px", top:iconBox.y + iconBox.height / 2 + "px", fontSize: 0},
        this.userPz() ?? this.centerLT({ fontSize: "1em"}),
        `all ${_gs_}ms`
      );
    }
    if (animated && score.pgs.length > 1) {
      // Instantly position the sash 1 page away to show a 1-page transition
      let startPn = (pn > 1) ? (pn - 1) : 2;
      let pgSpan = g.pg[this.props.WIDTH] + g.gap;
      let startSashStart = -(startPn - 1) * pgSpan;
      this.sash.style[this.props.LEFT] = (startSashStart / _pxPerEm_) + "em";
      this.pgGoTo(pn, true);
    } else {
      await this.pgGoTo(pn, false); // Awaited so the pgs are mounted when build() resolves.
    }
  }

  async pgCutBuild(cutPn) {
    // Rebuild after pg @cutPn was cut from the score, sliding the remaining pgs to close
    // the gap: record where each mounted pg is on-screen, rebuild instantly, then
    // animate each pg from its old to its new location.
    let before = new Map();
    for (let elm of this.sash.children) if (elm.pg) before.set(elm.pg, getBox(elm));
    await this.whileAlive(this.build(false));
    // pgs the rebuild newly mounted slide in with their neighbors on the same side of the cut
    let shift = {}, moves = [];
    for (let elm of this.sash.children) {
      if (!elm.pg) continue;
      let side = this.score.pnOf(elm.pg) >= cutPn ? "after" : "before";
      let old = before.get(elm.pg), now = getBox(elm);
      let d = old ? { x: old.x - now.x, y: old.y - now.y } : null;
      if (d) shift[side] ??= d;
      moves.push({ elm, side, d });
    }
    moves = moves.map(m => ({ ...m, d: m.d ?? shift[m.side] }))
      .filter(({ d }) => d && (Math.abs(d.x) >= 0.5 || Math.abs(d.y) >= 0.5));
    for (let { elm, d } of moves)
      Object.assign(elm.style, { transition: "none", transform: `translate(${d.x}px, ${d.y}px)` });
    reflow();
    for (let { elm } of moves)
      Object.assign(elm.style, { transition: `transform ${animMs(_gsgs_)}ms ease-in-out`, transform: "" });
    // Clean up by timer, not transitionend: a pg unmounted mid-slide never gets one.
    delayMs(animMs(_gsgs_) + 50, () => { for (let { elm } of moves) elm.style.transition = ""; });
  }

  async onDown(e) {
    if (this.inOp) {
      this.commitAnimId++;
      this.inOp = false;
    }
    if (await this.whileAlive(super.onDown(e))) return;
    let { LEFT, CLIENTX, WIDTH, X, VX } = this.props;
    let sashLimit = this.cell.geo.sashLimit;
    // A drag takes the score out of the roll's hands: stop the glide so the two never fight
    // over the sash, and remember to pick it up again when the gesture settles (below).
    // Note the order — rollStop() clears rollWas, so the intent is recorded afterwards.
    let rolling = this.rollOn;
    this.rollStop();
    this.rollWas = rolling;
    this.sash.setPointerCapture(e.pointerId);
    let frameBox = getBox(this.frame);
    let drag = new Drag(e, { minvelocity: 0.01 });

    this.navMv = listen(
      this.frame,
      ["pointermove"],
      ((emv) => {
        let clientX = emv[CLIENTX];
        // disallow dragging sash when pointer outside of frame, as it can expose
        // sash locations where no Pg is mounted
        if (clientX < frameBox[X] || clientX > frameBox[X] + frameBox[WIDTH]) return;
        // follow the user's move (drag.mvBuf.at(-1) is the previous mv event):
        let dx = clientX - drag.mvBuf.at(-1)[CLIENTX], to = this.sashStart + dx;
        this.sashStart = clamp(to, sashLimit, 0);
        // Past the start or end: only a move the clamp held back. A move with no motion along
        // the scroll (a touch's pointermoves often have none) is not one, nor is a return to
        // where the drag began, which mid-score flashed the alert.
        if (dx && this.sashStart != to) {
          Layout.pgAlert(dx > 0 ? "start" : "end");
          e.taken = true ;
        }
        this.sash.style[LEFT] = toEm(this.sashStart);
        this.spinRollers();
        drag.mv(emv) ;
      }).bind(this)
    );

    listen(
      this.frame,
      "pointerup",
      (async (eup) => {
        unlisten(this.navMv);
        this.navMv = null;
        drag.up(eup) ;
        let settle;
        if (this.rollWas) {
          // The roll will resume from wherever this gesture leaves the score, so snapping
          // would only fight it — and yank the page out from under the user's finger on
          // release. Settle as if Snap were off: the fling's coast if the release had speed,
          // otherwise right where the user let go. A hold or a tap is then just a pause.
          // (drag[VX] is only set when the release had speed — a jab or a lift leaves it
          // unset, and those settle in place.)
          settle = this.pgSnapTo(drag[VX] ?? 0, drag, true);
        }
        else if(drag.jab) {
          let visStart = Math.max(frameBox[X], 0);
          let visEnd = Math.min(frameBox[X] + frameBox[WIDTH], window[this.props.INNERWIDTH]);
          let mid = (visStart + visEnd) / 2;
          // convert pace from sec/snap to px/msec, reading pgSnap directly to avoid stale snapStep:
          let snap = this.cell.geo.pgSnap;
          let step = snap < 1 ? (this.snapMap[snap] ?? 0) : snap;
          if (step === "visible") step = 0;
          let pace = (step || 1) * _score_[this.props.MAXWIDTH] / _score_.layout.pace ;
          settle = this.pgSnapTo(eup[CLIENTX] > mid ? -pace : pace) ;
        }
        else if(drag.lift) settle = this.pgSnapTo(0);
        else  settle = this.pgSnapTo(drag[VX], drag);
        // Once the score has settled where the user left it, give it back to the roll — but
        // only if this gesture is what paused it (see onDown).
        await settle;
        this.rollResume();
      }).bind(this),
      { once: true }
    );
  }

  cancelNav() {
    if (!this.navMv) return;
    unlisten(this.navMv);
    this.navMv = null;
    // A cancelled gesture continues like the pointerup one: free if the roll will resume.
    this.pgSnapTo(0, null, this.rollWas).then(() => this.rollResume());
  }

  rollResume() {
    // Pick the automatic scroll back up after a drag paused it. A no-op unless a gesture
    // interrupted a running roll, so it is safe to call from anywhere a gesture can end.
    if (!this.rollWas) return;
    this.rollWas = false;
    this.rollStart();
  }

  shows(pg) {
    // Whether @pg is visible: the frame clips the sash, and a sliver of a page peeking in at an
    // edge doesn't count. Most of the page must be inside the frame or, for a page larger than
    // the frame, it must fill most of the frame.
    if (!pg.elm?.isConnected) return false;
    let r = getBox(pg.elm), f = getBox(this.frame);
    let most = (lo, hi, flo, fhi) => Math.min(hi, fhi) - Math.max(lo, flo) >= .9 * Math.min(hi - lo, fhi - flo);
    return r.width > 0 && most(r.left, r.right, f.left, f.right) && most(r.top, r.bottom, f.top, f.bottom);
  }

  async pgGoTo(pn, animated = true) {
    pn = parseInt(pn);
    // Going somewhere by name is the user taking the score in hand: hand the roll back to them.
    this.rollStop();
    let { pg, gap, sashLimit } = this.cell.geo;
    let pgSpan = pg[this.props.WIDTH] + gap;
    this.sashStart = clamp(-(pn - 1) * pgSpan, sashLimit, 0);
    this.snapStep = 1;       // whole-page; pgSnapTo corrects for snap setting on next gesture
    this.snapIndex = pn - 1;
    let pace = _score_[this.props.MAXWIDTH] / _score_.layout.pace;
    await this.pgCommit(pn, pace, animated);
  }

  async pgMount(pn) {
    pn = parseInt(pn);
    // Mount pages to ensure that [pn-pgShow, pn+pgShow] pages are mounted, as well
    // as "pgShow" previous and succeeding pages are checked out and mounted on
    // the sash.  All other pages on the sash are marked as unused.
    let { LEFT, RIGHT, TOP, BOTTOM, WIDTH } = this.props;
    let { gap, pgShow } = this.cell.geo;
    let pgWidth = this.cell.geo.pg[WIDTH];
    for (let pgElm of Array.from(this.sash.children)) {
      let pg = pgElm.pg;
      let sashPn = this.score.pnOf(pg);
      if (sashPn < pn - pgShow || sashPn > pn + pgShow) {
        pgElm.remove();
        this.score.pgUnuse(pg);
      }
    }

    pgShow = Math.max(pgShow, 4); // ensure at least 4
    for (let sashPn = pn - pgShow; sashPn <= pn + pgShow + 1; sashPn++) {
      let pg = await this.whileAlive(this.score.pgUse(sashPn));
      if (!pg || pg.elm.isConnected) continue; // possibly no page at i, or page already mounted
      pg.setZoom(this.cell.geo.zoom);

      Object.assign(pg.elm.style, {
        position: "absolute",
        [TOP]: toEm(gap),
        [LEFT]: toEm(gap + (pgWidth + gap) * (sashPn - 1)),
        [RIGHT]: "unset",
        [BOTTOM]: "unset",
      });
      this.sash.append(pg.elm);
    }
  }

  commitAnimId = 0; // prevent multiple pgCommit animation threads

  async pgCommit(pn, pace, animated = true) { // pace is px/msec
    let { LEFT, MAXWIDTH } = this.props;
    this.inOp = true;
    this.pnPost(pn);
    this.pagerLeft.build();
    this.pagerRight.build();
    await this.pgMount(pn);
    let target = this.sashStart / _pxPerEm_;
    if (!animated) {
      this.sash.style[LEFT] = target + "em";
      this.inOp = false;
      return;
    }
    let startLeft = parseFloat(this.sash.style[LEFT]) || 0;
    let duration = animMs(((this.snapStep || 1) * _score_[MAXWIDTH]) / pace);
    this.spinRollers(duration);
    let animId = ++this.commitAnimId;
    // The returned promise resolves when this slide is over — at rest, or superseded by a newer
    // commit, a new drag, or destruction — so awaiters can rely on the sash having come to rest
    // at sashStart. The drag's settle path relies on this: it hands the score back to the roll
    // only once the sash has actually stopped moving, or the two writers fight over its left.
    return new Promise((done) => {
      let start = performance.now();
      let step = (now) => {
        if (animId !== this.commitAnimId) return done();
        let t = duration ? Math.min((now - start) / duration, 1) : 1;
        let eased = 1 - Math.pow(1 - t, 3); // cubic ease-out: full speed start, decelerates to rest
        this.sash.style[LEFT] = (startLeft + (target - startLeft) * eased) + "em";
        if (t < 1) requestAnimationFrame(step);
        else { this.inOp = false; done(); }
      };
      requestAnimationFrame(step);
    });
  }

  async pgOpen(how, bookMarks) {
    if (bookMarks) return super.pgOpen(how);
    if (this.inOp) return;
    // See pgGoTo: a page turn is the user taking the score in hand. The next/prev cases go
    // through pgSnapTo rather than pgGoTo, so they need it here too.
    this.rollStop();
    let pn = parseInt(_score_.numbers.pn);
    // convert msec/snap to px/msec, reading pgSnap directly to avoid stale snapStep:
    let pgSnap = this.cell.geo.pgSnap;
    let pgSnapStep = pgSnap < 1 ? (this.snapMap[pgSnap] ?? 0) : pgSnap;
    if (pgSnapStep === "visible") pgSnapStep = 0;
    let pxPerMsec = (pgSnapStep || 1) * _score_[this.props.MAXWIDTH] / _score_.layout.pace ;
    switch (how) {
      case "next": return this.pgSnapTo(-pxPerMsec) ;
      case "prev": return this.pgSnapTo(pxPerMsec) ;
      case "first": return this.pgGoTo(1) ;
      case "last": return this.pgGoTo(this.score.pgs.length) ;
    }
    await this.pgGoTo(pn) ;
  }

  /**
   * After user action scrolls the sash, the code can snap to a specific
   * page boundary (or partial page).
   */

  snapMap = {"-4":0, "-3":"visible", "-2":1/4, "-1":1/3, "0":1/2}; // partial page snaps

  snapPns() {
    // Returns [leftPn, rightPn] using integer arithmetic to avoid float accumulation error.
    let {gap, pgShow, pgCount} = this.cell.geo ;
    let ss = this.snapStep, si = this.snapIndex;
    if (ss <= 0) {
      // free scroll: no snap grid, derive from sashStart
      let pgWidth = this.cell.geo.pg[this.props.WIDTH];
      let offset = (-this.sashStart) / (pgWidth + gap);
      return [Math.floor(offset) + 1, Math.min(Math.ceil(offset + pgShow), pgCount)];
    }
    if (ss >= 1) {
      // integer snap: each step is ss full pages, product is always exact
      let left = si * ss + 1;
      left = Math.min(left, pgCount - pgShow + 1) ; 
      return [left, Math.min(left + pgShow - 1, pgCount)];
    }
    // fractional snap: each step is 1/q pages — use integer division throughout
    let q = Math.round(1 / ss); // 2, 3, or 4
    let left  = Math.min(Math.trunc(si / q) + 1, pgCount);
    let right = Math.min(Math.trunc((si + q * pgShow - 1) / q) + 1, pgCount);
    return [left, right];
  }

  async pgSnapTo(vel, drag = null, free = false) {
    // move the page to requested snap point, animating at given velocity
    // vel is given in px/msec, but note:
    //            vel == 0 means snap to nearest (a no-op if pgSnap == 0)
    //                 > 0 means snap to right
    //                 < 0 means snap to left
    // (abs(vel) >= 1000) means snap immediately, i.e. no animation
    // @free ignores the Snap setting and lets the score settle where the gesture left it (with
    // the fling's coast if the release had speed): the roll resumes from there (see onDown), so
    // there is no boundary to snap to.
    let pace = Math.abs(vel) || _score_[this.props.MAXWIDTH] / _score_.layout.pace;

    let { WIDTH, X, INNERWIDTH } = this.props;
    let { gap, pgSnap, sashLimit } = this.cell.geo;
    let pgWidth = this.cell.geo.pg[WIDTH];
    let pgSpan = pgWidth + gap;
    let frameBox = getBox(this.frame);
    let visSize = Math.min(frameBox[X] + frameBox[WIDTH], window[INNERWIDTH]) - Math.max(frameBox[X], 0);

    // Resolve snap width
    let snap = free ? 0 : pgSnap < 1 ? (this.snapMap[pgSnap] ?? 0) : pgSnap;
    let snapWidth;
    if (snap == "visible") {
      snapWidth = visSize;   // snap by visible screen amount (non-integer pages OK)
      this.snapStep = 0;     // snapPns() derives page from sashStart
    } else {
      this.snapStep = snap;
      snapWidth = pgSpan * snap;
    }

    if (snapWidth > 0) {
      // Snap to nearest boundary, then step one unit in the gesture direction
      let snapIndex = Math.round(-this.sashStart / snapWidth);
      if (vel > 0) snapIndex--;
      else if (vel < 0) snapIndex++;
      this.sashStart = -snapIndex * snapWidth;
      this.snapIndex = snapIndex;
    } else if(drag) {
        // Free-scroll:  drag defined, and pgSnap == 0: kinematic fling 
        let { to, dt } = Drag.fling(this.sashStart, sashLimit, 0, vel);
        this.sashStart = to;
        pace = _score_[this.props.MAXWIDTH] / dt;  // back-compute pace so pgCommit duration = dt
    }

    let targetSash = this.sashStart;
    this.sashStart = clamp(this.sashStart, sashLimit, 0);
    if (targetSash != this.sashStart)
      Layout.pgAlert(targetSash > 0 ? "start" : "end");
    if (snapWidth > 0)
      this.snapIndex = Math.round(-this.sashStart / snapWidth);
    let [newPn] = this.snapPns();
    await this.pgCommit(newPn, pace);
  }

  /**
   * Automatic scrolling: glide the sash along the score at a steady rate, at a speed the
   * user sets in seconds per page (cell.stash.roll).
   *
   * Impl note: this deliberately does not route through pgSnapTo/pgCommit. Those animate
   * between *snap points*, so driving the roll through them would let the Snap and Pace
   * settings change how fast the score scrolls on its own. The roll instead moves the sash
   * directly, and borrows only the parts of a drag that make it behave like one: mounting
   * the pages it reaches (pgMount), posting the page it is on (pnPost), and turning the
   * rollers (spinRollers).
   */

  rollStart() {
    // Begin the roll. Returns whether a roll is now running: it refuses to start when a roll
    // is already running, when the score is too short to scroll, and when the sash has nowhere
    // left to go (either the whole score fits, or we are already at the end).
    if (this.rollOn || this.destroyed) return false;
    if (!(this.cell.stash.roll > 0) || this.score.pgs.length < 2) return false;
    let { sashLimit } = this.cell.geo;
    // sashLimit is 0 when the whole score is on screen, and sashStart only ever travels from 0
    // down to sashLimit, so this is exactly the "nowhere to roll" test.
    if (sashLimit >= 0 || this.sashStart <= sashLimit) return false;
    // The roll writes the sash position every frame, so it must be the only writer: cancel a page
    // slide still in flight (a drag's snap settling, or a pgGoTo animation) so the two never fight
    // over the sash's left. The score jumps to where the slide was headed, then glides on.
    if (this.inOp) { this.commitAnimId++; this.inOp = false; }
    this.rollOn = true;
    this.rollWas = false;
    this.rollPn = 0; // force a mount and a pnPost on the first tick, wherever the sash is
    this.rollLast = performance.now();
    // A roll is free scrolling: it crosses snap boundaries rather than stopping on them.
    // snapStep 0 makes snapPns() derive the page from the sash itself, so the pagers track
    // the roll. pgSnapTo resets snapStep from the Snap setting on the next gesture.
    this.snapStep = 0;
    let animId = ++this.rollAnimId;
    let step = (now) => {
      if (animId !== this.rollAnimId) return; // stopped, or superseded by a newer roll
      let { WIDTH } = this.props;
      let { gap, pg, sashLimit } = this.cell.geo;
      // A tick can be late (a hidden tab, a busy main thread). Clamp the step so the score
      // cannot jump, and never let a backwards clock run it in reverse.
      let dt = clamp(now - this.rollLast, 0, 100);
      this.rollLast = now;
      // One page span per "roll" seconds. Read live, so moving the speed slider mid-roll
      // takes effect on the very next tick.
      let pxPerMsec = (pg[WIDTH] + gap) / (this.cell.stash.roll * 1000);
      let to = this.sashStart - pxPerMsec * dt; // forward is toward sashLimit, which is negative
      let end = to <= sashLimit;
      this.sashStart = clamp(to, sashLimit, 0);
      this.sash.style[this.props.LEFT] = toEm(this.sashStart);
      this.spinRollers();
      // Follow a drag's lead: mount the pages the roll has reached and release the ones
      // behind it, and keep the page number and pagers in step.
      let [pn] = this.snapPns();
      if (pn != this.rollPn) {
        this.rollPn = pn;
        this.pgMount(pn);
        this.pagerLeft.build();
        this.pagerRight.build();
        this.pnPost(pn);
      }
      if (end) {
        // The end of the score: stop, and mark it the way scrolling past the end does.
        this.rollStop();
        Layout.pgAlert("end");
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    this.rollPost();
    return true;
  }

  rollStop() {
    let was = this.rollOn;
    this.rollOn = false;
    this.rollWas = false;
    this.rollAnimId++; // the running tick sees a stale id and ends itself
    if (was) this.rollPost(); // only when there was a roll to stop: onDown calls this every drag
  }

  rollPost() {
    // Announce the roll's state, so the AutoScroll widget can follow it — in particular when
    // the roll stops by itself at the end of the score, or when a drag pauses it.
    _body_.dispatchEvent(new CustomEvent("ROLL", { detail: { sender: this } }));
  }

  rollToggle() {
    if (this.rollOn) this.rollStop();
    else this.rollStart();
    return this.rollOn; // the state the roll is in now
  }

  spinRollers(dur = 0) {
    // Simulate left/right roller spin  (tracking the motion of this.sash),
    // by translating the roll patterns modulus the roll's girth.
    // The spin will continue for dur msecs (defaults to 0).
    let until = performance.now() + dur;
    let { LEFT, RIGHT, OFFSETLEFT, OFFSETWIDTH } = this.props;
    let rollGirth = this.leftRoll[OFFSETWIDTH]; // width is same as height
    let leftStyle = this.leftRollPattern.style;
    let rightStyle = this.rightRollPattern.style;
    leftStyle[LEFT] = rightStyle[RIGHT] = "unset";
    let track = () => {
      // rollers and pagers dimensions are px, not ems
      let rollPos = this.sash[OFFSETLEFT] % rollGirth;
      leftStyle[RIGHT] = rollPos + "px";
      rightStyle[LEFT] = -rollPos - rollGirth + "px";
      if (performance.now() < until) delay(3, () => track());
      else this.sash.style.transition = "unset";
    };
    track();
  }
}

/**
class TableLayout
  Lays out all pages in a 2-dimensional grid defined by specifying
  either a fixed number of pages per row.  The gap between rows and
  columns can be specified independently, and if negative, cause
  the pages to overlap, similar to a fanned-out deck of cards.
**/
class TableLayout extends Layout {
  /*  
     Ascii art of layout's dom hierarchy:

                    elm (pz)
                     |
                   table
                     |
                   grid
                   / | \
                  /  |  \
                 pg  pg pg ...

   */

  static gridMargin = `${1.25 / _smallScreen_}em`;

  static css = css(
    "TableLayout",
    `
        .TableLayout__table {
          position: absolute;
          touch-action:none;
          overflow:hidden;
        }
        .TableLayout__grid {
          margin: ${TableLayout.gridMargin};
          position:relative;
        }
        .TableLayout__pg {
          box-shadow: -.05em .05em 0.5em #8888, .25em .25em 1.5em #8888; 
          background-size: contain;
          z-index: 1;
          background-repeat: no-repeat;
          background-position: center center;
        }
        .TableLayout__pg-active {
         /* active page is larger than others, and on top in z-order */
          transform: scale(1.15);
          z-index: 3;
        }
        .TableLayout__pn {
          position:absolute;
          font-size:${1 / _smallScreen_}em;    
          line-height:${1 / _smallScreen_}em; 
          color: #000; /* on the page, which is white in every theme */
          text-shadow: .075em 0 .2em #bbb, -.075em 0 .2em #bbb, 0 .075em .2em #bbb, 0 -.075em .2em #bbb;
          pointer-events: none;
          z-index: 2;
        }
        /* In Marked, the number of pages in a thumbnail's section, across from its page number */
        .TableLayout__count {
          position: absolute;
          right: .3em;
          top: .1em;
          font-size: ${.7 / _smallScreen_}em;
          line-height: 1.2;
          display: flex;
          align-items: center;
          gap: .1em;
          color: #000;
          text-shadow: .075em 0 .2em #bbb, -.075em 0 .2em #bbb, 0 .075em .2em #bbb, 0 -.075em .2em #bbb;
          pointer-events: none;
          z-index: 2;
        }
        /* A bookmarked page's number is on a ribbon (of color --bk), notched at its foot,
           with a hairline edge so even a white one shows on the page. (The ribbon is a
           clipped ::before, as clip-path would clip away an edge drawn on the element.) */
        .TableLayout__pn--bookmark {
          padding: 0 .2em .45em;
          filter: drop-shadow(0 0 .5px #000) drop-shadow(0 0 .5px #000);
        }
        .TableLayout__pn--bookmark::before {
          content: "";
          position: absolute;
          inset: 0;
          z-index: -1;
          background: var(--bk);
          clip-path: polygon(0 0, 100% 0, 100% 100%, 50% calc(100% - .3em), 0 100%);
        }
   `
  );

  bMarkTimer = new Schedule();
  active = null; // active pg

  elm = helm(`
    <div data-tag="TableLayout" class="pz">
      <div data-tag="layout" class="Layout TableLayout__table">
        <div data-tag="grid" class="TableLayout__grid">
        </div>
      <div>
    </div>
  `);

  constructor(score, cell) {
    super(score, cell);
    Object.assign(this, dataIndex("tag", this.elm));
    _body_.append(this.elm);
    this.pointerListener = listen(this.layout, ["pointerdown"], this.onDown.bind(this));
  }

  destructor() {
    this.buildDialog?.remove();
    this.buildDialog = null;
    this.bMarkTimer.cancel(); // A long press under way mustn't bookmark after the layout is gone.
    super.destructor();
    unlisten(this.pointerListener);
  }

  async doBuild(animated=true) {
    // @animated set to false to skip some of the animation effects during building...
    // When true, we build 1 page per animation frame, and move the layout as more
    // rows are added. This works fine for initial builds, but is too much if
    // we're rebuilding after a cut or paste.
    this.animated = animated;
    if(this.active) {
      this.active.classList.remove("TableLayout__pg-active");
      this.active.querySelector(".canvas-container")?.remove();
      this.active = null;
    }
    Object.assign(this, this.cell.stash);
    // pages is from cell.stash: it determines the number of pages per row
    let { grid, pages, score, layout } = this;

    // Compute layout at a 1em fontSize
    clearChildren(grid);
    this.elm.style.fontSize = "1em";
    let gridMargin = parseFloat(TableLayout.gridMargin) * _pxPerEm_;
    let tableWidth = innerWidth - Layout.margin * 2 ;
    let gridWidth = tableWidth - gridMargin * 2;
    let hStep = this.horizontalGap * 0.01 + 1; // as fraction of pgWidth
    let vStep = this.verticalGap * 0.01 + 1; // as fraction of pgHeight
    let pgWidth = gridWidth / ((pages - 1) * hStep + 1);
    let pgHeight = (score.maxHeight / score.maxWidth) * pgWidth;

    layout.style.width = toEm(tableWidth);
    grid.style.width = `calc(${toEm(tableWidth)} - ${gridMargin * 2}px)`;
    this.pgWidth = pgWidth;
    this.pgHeight = pgHeight;
    this.gridMargin = gridMargin;
    // pre-compute position of pgs in the grid
    this.gridCoords = [];
    let xStep = pgWidth * hStep;
    let yStep = pgHeight * vStep;
    // The page numbers that get a thumbnail: every page, or in the Marked view only page 1 and
    // the bookmarked pages. There, each thumbnail stands for its section: its page and the pages
    // after it, up to the next page shown.
    let shown = score.pgs.map((_pg, i) => i + 1).filter((pn) => !this.marked || pn == 1 || score.pgs[pn - 1].bookmark);
    let pgCount = shown.length;
    for (let i = 0, top = 0; i < pgCount; top += yStep) {
      for (let col = 0, left = 0; col < pages && i < pgCount; i++, col++, left += xStep)
          this.gridCoords.push({pn: shown[i], top,  left});
    }

    // position layout for start of pg generation animation (a noop if this.animated == false)
    this.toXY(Layout.margin, Layout.margin + gridMargin + pgHeight / 2);

    // Now add all pages
    if(this.score.pgs.find((pg) => pg.thumbElm == null)) { 
      // ...then one or more thumbnails are not built: animate the (possibly lengthy) building process
      let cancelled = false;

      let dialogElm = this.buildDialog = dialog("",{ Cancel: { svg: "Cancel" } }, (e,_x,_y,args) => {
        cancelled = true;
        args.close();
      });

      // Keep 3 thumbnails rendering (in parallel: pdf.js's worker parses one while another is
      // drawn), each starting the one 3 ahead as it finishes, while gen appends them in order
      let thumbs = [], done = [], shown = 0, start = performance.now();
      let ahead = (k) => {
        if (k >= this.gridCoords.length || cancelled || this.destroyed) return;
        let next = () => { done[k] = performance.now(); ahead(k + 3); };
        // next() runs whether the thumbnail succeeds or fails, so a failure doesn't stop the
        // pipeline. buildPg awaits the same promise and reports any error; passing next as the
        // rejection handler also keeps an error from going unhandled if a cancel means buildPg
        // never awaits it.
        (thumbs[k] = this.score.pgs[this.gridCoords[k].pn - 1].getThumbElm(false, () => this.destroyed || cancelled)).then(next, next);
      };
      [0, 1, 2].forEach(ahead);
      let gen = async(i) => {
        if(this.destroyed) return; // It runs from delay(), so it may outlive the layout.
        dialogElm.firstChild.innerHTML = `Building: ${Math.round((i/pgCount)* 100)}%<hr>`;
        let {pn, top} = this.gridCoords[i];
        // Potentially expand the gridHeight to accomodate the next row:
        let gridHeight = top + pgHeight;
        grid.style.height = toEm(gridHeight);
        let nextTop = innerHeight - gridHeight - Layout.margin;
        if (nextTop < Layout.margin) this.toXY(Layout.margin, nextTop);
        let elm = await this.buildPg(pn, thumbs[i]);
        if(!elm) return;
        // Parallel renders finish in bunches: space their appends by the recent mean interval.
        // The first 3 are spaced by the mean since the build began.
        await new Promise((res) => delayMs(shown + (done[i] - (done[i - 3] ?? start)) / Math.min(i + 1, 3) - performance.now(), res));
        if(this.destroyed) return;
        shown = performance.now();
        grid.append(elm);
        if(++i < this.gridCoords.length && !cancelled)  {
            this.animated ? delay(1, async () => await gen(i)): await(gen(i));
        }
        else {
          dialogElm.buttonsElm.self.fire("Cancel");
          this.buildDialog = null;
          this.buildAux();
        }
      }
      await gen(0);
    }
    else {
      // ...then all thumbnails already built
      for(let {pn, top} of this.gridCoords) {
        let gridHeight = top + pgHeight ;
        grid.style.height = toEm(gridHeight);
        let nextTop = innerHeight - gridHeight - Layout.margin;
        if (nextTop < Layout.margin) this.toXY(Layout.margin, nextTop);
        let elm = await this.buildPg(pn);
        if(!elm) return;
        grid.append(elm);
      }
      this.buildAux() ;
    }
  }

  buildAux() {
    // set layout's final position/size, based on this.fit (or the saved pan-zoom from userPz(), if any). Called after
    // build one of 2 locations: 1. all thumbnails 2. user cancelled in-flight thumbnail build
    let iconBox = getBox(dataIndex("tag", this.cell.elm).cellIcon);
    let pz = this.userPz();
    if (pz || this.animated) numb(this.elm, _gs_);
    if(pz)
      animate(this.elm, { left:iconBox.x + iconBox.width / 2 + "px", top:iconBox.y + iconBox.height / 2 + "px", fontSize: 0},
        pz, `all ${_gs_}ms`);
    else {
      if(this.fit == "Height") { // reduce fontSize so layout fits window's height
        // Guard the division: a collapsed layout (offsetHeight 0, e.g. when the
        // vertical-gap slider stacks every row at top 0) would set fontSize to
        // "Infinityem" — invalid, so the page would misrender. Only refit when
        // the measured height is finite and positive.
        let h = this.layout.offsetHeight;
        if (h > 0) this.elm.style.fontSize = (innerHeight - Layout.margin * 2) / h + "em";
      }
      if(this.animated)
        animate(this.elm, { left:iconBox.x + iconBox.width / 2 + "px", top:iconBox.y + iconBox.height / 2 + "px", fontSize: 0},
          this.centerLT({ fontSize: this.elm.style.fontSize}), `all ${_gs_}ms`);
      else 
        this.centerLT({ fontSize: this.elm.style.fontSize}); 
    }
  }

  coords(pn) {
    // The grid position ({ pn, top, left }) of page @pn's thumbnail, or undefined if it has none
    return this.gridCoords.find((c) => c.pn == pn);
  }

  sectionCount(pn) {
    // In the Marked view, the number of pages in the section that starts at page @pn (a page with
    // a thumbnail): from @pn up to the next page shown. Otherwise 1.
    if (!this.marked) return 1;
    return (this.gridCoords.find((c) => c.pn > pn)?.pn ?? this.score.pgs.length + 1) - pn;
  }

  section(pn) {
    // The page number of the thumbnail that stands for page @pn: @pn itself, or in the Marked view
    // the start of its section (the nearest bookmarked page, or page 1, at or before it).
    return this.gridCoords.findLast((c) => c.pn <= pn)?.pn ?? 1;
  }

  cropTarget() {
    // The page the Crop panel should crop: the active thumbnail's page (in the Marked view, the
    // first page of its section), whatever page number the panel asks for, or null if none.
    let pg = this.active?.pg;
    return pg?.elm?.isConnected ? pg : null;
  }

  async cropStep(pn, by) {
    // For the Crop panel's back and forward buttons: step to the previous or next thumbnail, as the
    // layout's own paging does (see pgOpen). Stepping past either end shows the start/end alert,
    // as the other layouts do.
    let shown = this.gridCoords.map((c) => c.pn), i = shown.indexOf(this.section(_score_.numbers.pn)) + by;
    if (i < 0 || i >= shown.length) Layout.pgAlert(by < 0 ? "start" : "end");
    else await this.pgOpen(by < 0 ? "prev" : "next");
    return this.cropTarget();
  }

  cropPgs(pg) {
    // The pages that a crop of @pg is applied to: in the Marked view, all of @pg's section;
    // otherwise just @pg.
    if (!this.marked) return [pg];
    let first = this.section(this.score.pnOf(pg));
    return this.score.pgs.slice(first - 1, first - 1 + this.sectionCount(first));
  }

  async buildPg(pn, thumb)
  {  // build elm to hold thumbnail (@thumb: pg's getThumbElm() already in flight, if any)
    let {left, top} = this.coords(pn);
    let pg = this.score.pgs[pn - 1];
    let elm = await this.whileAlive(thumb ?? pg.getThumbElm(false, () => this.destroyed));
    if(!elm) return;
    elm.classList.remove("TableLayout__pg-active");
    elm.pn = pn;
    elm.pg = pg;
    Object.assign(elm.style,{
       position:"absolute",
       height:toEm(this.pgHeight),
       width:toEm(this.pgWidth),
       left:toEm(left),
       top:toEm(top),
    });  
    if(this.pnShow) {
      // add a page number elm (or refresh, it elm already has a page number elm) to upper left corner of elm
      let pnElm = elm.getElementsByClassName("TableLayout__pn").item(0) || helm(`<div class="TableLayout__pn"></div>`);
      pnElm.pg = pg; // Pn div is clickable
      pnElm.pn = pn; 
      Object.assign(pnElm.style, { top: 0, left: 0 });
      setBookmark(pnElm, this.score.pgs[pn - 1].bookmark);
      elm.append(pnElm);
      pnToDiv(pn, pnElm, false);
    }
    else
      clearChildren(elm);
    // In Marked, the number of pgs in the thumbnail's section.
    let countElm = elm.querySelector(".TableLayout__count");
    if (this.marked) {
      let count = this.sectionCount(pn);
      countElm ??= helm(`<div class="TableLayout__count"></div>`);
      countElm.innerHTML = `${count}${iconSvg("Page", { size: "1.2em" })}`; // A number and the pages icon, so no words to translate.
      elm.append(countElm);
    }
    else countElm?.remove();
    if (pn == this.section(_score_.numbers.pn))
       await this.buildPgActive(pn, elm) 
    else this.score.pgUnuse(pg);
    return elm;
  }

  async buildPgActive(pn, elm) {
    if (this.active) {
      // Turn current active elm into a normal, "inactive" elm. 
      // ...rebuild thumbnail, as elm could have been ink'ed.
      let inactive = await this.whileAlive(this.active.pg.getThumbElm(true, () => this.destroyed));
      // A rebuild (doBuild) during the await clears this.active; it mounts the active pg itself.
      if(!inactive || !this.active) return;
      // copy pg, pn, and, if existing, move pagenumber to inactive
      inactive.pg = this.active.pg;
      inactive.pn = this.active.pn;
      let pnElm = this.active.querySelector(".TableLayout__pn");
      if(pnElm) inactive.append(pnElm);
      let countElm = this.active.querySelector(".TableLayout__count");
      if(countElm) inactive.append(countElm);
      this.score.pgUnuse(inactive.pg);
      // give inactive correct coords, then en-dom it:
      let {left, top} = this.coords(inactive.pn);
      Object.assign(inactive.style,{
         position:"absolute",
         height:toEm(this.pgHeight),
         width:toEm(this.pgWidth),
         left:toEm(left),
         top:toEm(top),
      });  
      this.active.replaceWith(inactive);
    }
    // Now build the new active pg:
    let pg = await this.whileAlive(this.score.pgUse(pn, false));
    // A null elm means this foreground inflate was aborted — i.e. a newer build
    // superseded this one (rapid layout switching). Bail the stale build; the
    // newer one will mount the active page. (Non-abort inflate errors re-throw,
    // so elm===null here can only be the supersede signal, not a silent failure.)
    // elm keeps its pg (see buildPg) until then: a null one would break the next switch.
    if (!pg || !pg.elm) return;
    elm.pg = pg;
    elm.pn = pn;
    pg.elm.style.display = "block";
    // increase zoom to help distinguish active pg
    pg.setZoom(this.pgHeight / pg.score.maxHeight);
    elm.append(pg.elm);
    elm.classList.add("TableLayout__pg-active");
    this.active = elm;
  }


  Organizer = class {
    // This embedded class manages dragging to reorder pgs

    // Here, we slide the active thumbnail elm. As we do, up to
    // 2 thumbnails to the left of it move slightly left, and
    // up to 2 thumbnails to the right of it move slightly to the
    // right to create a "split" where the active thumbnail will
    // be moved on pointer up. The 4 thunbmails involved in
    // the split are stored in the split array: it acts like
    // a moving window of elements. A visual split is created
    // by translating split 0 and 1 to the left and 2 and 3
    // to the right.  A correspnding splitSyles array
    //that store their original styles for easy
    // reverting.

    splits = [null, null, null, null]; 
    splitsStyle = ['', '', '', ''];

    constructor(e, layout) {
      this.e = e;
      this.layout = layout;
      this.gridMargin = parseInt(this.layout.gridMargin);
      this.active = this.layout.active;
      let actBox = getBox(this.active);
      Object.assign(this.active.style, { 
        pointerEvents: "none", 
        position: "absolute", 
        opacity: ".75", 
        zIndex: 99,
        fontSize: this.layout.elm.style.fontSize
      });
      this.offset = { x: actBox.width / 2, y:actBox.height / 2};
      _body_.append(this.active);
      // create list of transitions for our "splits"
      let box = getBox(e.target);
      this.splitsTransform = [-4, -2, 2, 4].map(d => `translateX(${box.width/d}px)`);
    }

    mv(emv) {
      let {splits, splitsStyle} = this;
      this.active.style.left = emv.clientX - this.offset.x + "px";
      this.active.style.top = emv.clientY - this.offset.y + "px";
      let target = document.elementFromPoint(emv.clientX, emv.clientY);
      if(target?.classList.contains("TableLayout__pg")) {
        let box = getBox(target);
        let newSplits = emv.clientX < box.x + box.width / 2
          ? [target.previousSibling?.previousSibling,target.previousSibling, 
             target, target?.nextSibling]
          : [target?.previousSibling,target, 
             target.nextSibling, target.nextSibling?.nextSibling];
        if(newSplits[1] != splits[1] || newSplits[2] != splits[2]) {
          splits.forEach((elm, i) => elm && (elm.style.cssText = splitsStyle[i]));  // restore old styles
          newSplits.forEach((elm, i) => { // apply new styles
            if(elm) {
              splitsStyle[i] = elm.style.cssText;
              elm.style.transform = this.splitsTransform[i];
              elm.style.transition = `${animMs(250)}ms ease-in-out`;
            }
          });
          this.splits = newSplits;
        }
        this.toPn = this.splits[1]?.pn || 0;
      }
      else if(!target?.closest(".TableLayout__table")) {
        // move outside table: reset split
        this.splits.forEach((elm, i) => elm && (elm.style.cssText = this.splitsStyle[i]));
        this.toPn = null;  
      }
      else if(this.toPn == null) // released over table...no split...move active back home
         this.toPn = this.active.pn;
    }

    async up() {
      this.splits.forEach((elm, i) => elm && (elm.style.cssText = this.splitsStyle[i]));
      let score = this.layout.score;
      if (this.layout.marked) return this.upMarked();
      if(this.toPn == null) {
        // Then this is a cut operation
        this.layout.pasting = true ;
        let active = this.active;
        score.pgCut(active.pn);
        setPaste([await active.pg.clone(true)]);
        // Restore styles before animating so they are captured cleanly for undo
        Object.assign(active.style, { pointerEvents: "auto", opacity: "1", zIndex: 2, fontSize: ""});
        this.layout.animateToCell(active.pg, getBox(active.pg.elm), false, _menu_.rings.page.cells.paste, "table",
          () => this.layout.build(false));  // build() wrapper clears layout.pasting
        return;
      }        
      if(this.active.pn > this.toPn) this.toPn++;
      score.pgMv(this.active.pn, this.toPn);
      // re-insert this.active at its new position: when pn == 1: prepend, else -1 it to make it 0-based, plus
      // additional -1 to identify element we'll insert after:
      if(this.toPn == 1) this.layout.grid.prepend(this.active);
      else {
         let sibling = this.layout.grid.children.item(this.toPn-2);
         // After a cancelled build, the grid may end before toPn: then append.
         if (sibling) sibling.after(this.active);
         else this.layout.grid.append(this.active);
      }
      Object.assign(this.active.style, { pointerEvents: "auto", opacity: "1", zIndex: 2, fontSize: ""});
      // put each thumbElm into its correct grid location
      for(let {left, pn, top} of this.layout.gridCoords) {
        let elm = score.pgs[pn-1]?.thumbElm;
        if (!elm) continue; // unbuilt thumbnail (e.g. cancelled build): nothing to re-place
        let pnElm = elm.querySelector(".TableLayout__pn");
        if(pnElm) pnToDiv(pn, pnElm, false);
        elm.pn = pn;
        elm.pg = score.pgs[pn-1];
        Object.assign(elm.style, { left:toEm(left), top:toEm(top) });
      }
      this.layout.pnPost(this.toPn); 
    }

    async upMarked() {
      // Marked: the dragged thumbnail's whole section is cut (dropped off the table) or moved (to
      // the gap between two others), then the layout is rebuilt
      let { layout, active } = this, score = layout.score, from = active.pn, count = layout.sectionCount(from);
      Object.assign(active.style, { pointerEvents: "auto", opacity: "1", zIndex: 2, fontSize: ""});
      if (this.toPn == null) {
        if (count == score.pgs.length) {
          toast("Can't cut last section.");
          layout.grid.append(active); // Off the body, so that the rebuild clears it.
          return layout.build(false);
        }
        layout.pasting = true;
        let cloning = Promise.all(score.pgs.slice(from - 1, from - 1 + count).map((pg) => pg.clone(true)));
        score.pgCut(from, true, count);
        if (count > 1) toast(`Cut ${count} pages`);
        setPaste(await cloning);
        layout.animateToCell(active.pg, getBox(active.pg.elm), false, _menu_.rings.page.cells.paste, "table",
          () => layout.build(false));  // build() wrapper clears layout.pasting
        return;
      }
      // the gap: after the section of the thumbnail left of it (toPn), or at the start (toPn 0)
      let gap = this.toPn == 0 ? 1 : this.toPn + layout.sectionCount(this.toPn), first = gap > from ? gap - count : gap;
      if (this.toPn != from && first != from) {
        score.pgMv(from, first, count);
        layout.markInserted(score, first, count);
        layout.pnPost(first);
      }
      layout.grid.append(active); // Off the body, so that the rebuild clears it.
      await layout.build(false);
    }
  }


  async onDown(e) {
    // With an Ink cell active, a press on a thumbnail starts annotating it: see inkThumb
    if (_menu_.activeRing?.key == "ink" && _menu_.activeRing.activeCell && e.isPrimary && !e.ctrlKey && !this.pasting) {
      let elm = e.target.closest?.(".TableLayout__pg");
      if (elm && elm != this.active) return this.inkThumb(e, elm);
    }
    // The pasting guard (set during an in-flight cut/copy) is checked in super.onDown().
    if (await this.whileAlive(super.onDown(e))) return;
    this.layout.setPointerCapture(e.pointerId);
    let elm = e.target.closest(".TableLayout__pg");
    if(!elm) return;
e.taken = true ; 
    let {pg, pn} = elm;
    let pnElm = elm.querySelector(".TableLayout__pn");
    if(pnElm) {
      this.bMarkTimer.run(_gs_, () => {
        // toggle bookmark for this pg
        setBookmark(pnElm, pg.bookmark = pg.bookmark ? null : nextBkColor(pg));
        _body_.dispatchEvent(new CustomEvent("BOOKMARK"));
        if (this.marked && !pg.bookmark && pn != 1) this.build(false); // Its section joins the one before.
      });
    };

    // Note: code works around a race condition...if await this.pgGoTo(pn) takes
    // too long, it might not complete before pointerup is dispatched. But we
    // want it to run before pointermove or pointerup so that, if needed, the touched
    // pg "becomes" the active pg before the move. For this reason, we register
    // pointerup immediately, but it's actually work is delay'ed until
    // built is true, after this.pgGoTo has returned.
    let drag = new Drag(e) ;
    let cursor = null;
    this.navMv = null;
    let built = false;

    listen(this.layout, "pointerup", async (eup) => {
      this.bMarkTimer.cancel();
      let endGesture = () => {
        if(!built) delay(1, () => endGesture());
        else {
          unlisten(this.navMv);
          this.navMv = null;
          if(cursor) cursor.up(eup);
        }
      }
      endGesture();
     },
     { once: true }
    );

    // The pointerup's endGesture waits for built before it ends the drag. Set it in a finally, so
    // that it's set even if pgGoTo throws or the layout is destroyed meanwhile: otherwise endGesture
    // would keep polling forever.
    try {
      await this.pgGoTo(pn);
    } finally {
      built = true;
    }

    this.navMv = listen(this.layout, "pointermove", (emv) => {
      drag.mv(emv) ;
       if(drag.moved) {
         if(this.score.pgs.length == 1) {  // can't drag/cut the only page out of the table
           toast("Can't cut last page.");
           return;
         }
         this.bMarkTimer.cancel();
         // No active pg if a newer build superseded this pgGoTo: nothing to drag.
         if(!cursor && !this.active) return;
         if(!cursor) cursor = new this.Organizer(e, this);
         cursor.mv(emv);
       }
    });
  }

  // An Ink cell's gesture @e begun on thumbnail @elm: make its pg current, then hand the gesture
  // to the pg's canvas, as if it had begun there. The pg grows about the pointer (not its center),
  // s.t. the point under the pointer stays put; and the pointer's moves while the pg inflates are
  // replayed, s.t. a stroke begun at once isn't cut short.
  async inkThumb(e, elm) {
    e.taken = true;
    let box = getBox(elm), seen = [];
    elm.style.transformOrigin = `${(e.clientX - box.x) / box.width * 100}% ${(e.clientY - box.y) / box.height * 100}%`;
    let rec = listen(window, ["pointermove", "pointerup", "pointercancel"],
      (ev) => { if (ev.pointerId == e.pointerId) seen.push(ev); }, { capture: true });
    try {
      await this.whileAlive(this.pgGoTo(elm.pn));
    } finally {
      unlisten(rec);
    }
    let upper = this.active == elm && elm.pg?.canvas?.upperCanvasEl;
    if (!upper) return;
    // Replay the gesture on the page's canvas. Passing the original event as the second argument
    // copies its fields (coordinates, pointerId, buttons...) into the new one.
    for (let ev of [e, ...seen]) upper.dispatchEvent(new PointerEvent(ev.type, ev));
  }

  cancelNav() {
    this.bMarkTimer.cancel();
    if (!this.navMv) return;
    unlisten(this.navMv);
    this.navMv = null;
  }

  async pgGoTo(pn) {
    // active page was reselected: noop, but (Marked) the current pn may be later in its section
    if (this.active?.pn == pn) return this.pnPost(pn);
    // After a cancelled build, thumbnails beyond the cancel point don't
    // exist; navigating to one (e.g. End key) is a noop rather than a crash.
    let elm = [...this.grid.children].find((elm) => elm.pn == pn);
    if (!elm) return;
    this.inOp = true;
    this.pnPost(pn);
    // turn elm at pn into an active (full) pg
    await this.buildPgActive(pn, elm);
    this.inOp = false;
  }

  async pgOpen(how, bookMarks) {
    if (bookMarks) return super.pgOpen(how);
    // Ignore rapid page turn requests while operation is in progress
    if (this.inOp) return;

    // step through the shown pgs (Marked: the sections), stopping at either end (no wrap)
    let shown = this.gridCoords.map((c) => c.pn), i = shown.indexOf(this.section(_score_.numbers.pn));
    switch (how) {
      case "next":  i++; break;
      case "prev":  i--; break;
      case "first": i = 0; break;
      case "last":  i = shown.length - 1; break;
    }
    if (i < 0 || i >= shown.length) return;
    await this.pgGoTo(shown[i]);
  }

  renumber() {
    // called when score.numbers.[first/prelim] has changed...update all our pnElms
    for (let pnElm of [...document.getElementsByClassName("TableLayout__pn")])
       pnToDiv(pnElm.pn, pnElm, false);
  }


  // Set Layout's position s.t. this.elm's first child's left and/or top is at x and/or y.
  // Used when animating a build.
  toXY(x = null, y = null) {
    if (this.animated) {
      let box = getBox(this.elm.firstElementChild);
      if (x) this.elm.style.left = x + box.width / 2 + "px";
      if (y) this.elm.style.top = y + box.height / 2 + "px";
    }
  }
}

/**
Class Pager
 Implements Pagers used by Book and Scroll Layouts (but not Tablelayout)
 to quickly change pages through user interaction.
**/

class Pager {
  static css = css(
    "Pager", `
    .Pager {
      position:absolute;
      top:0;
      font-size: ${50 / _smallScreen_}px;
      line-height: ${50 / _smallScreen_}px;
      text-align:center;
      transition: opacity calc(350ms * var(--anim)) ease-in-out;
     }
     .Pager__cursor {
       position:absolute;
       color: #1f2328;
       text-shadow: .5px .5px #fff6,-1px -1px #fff6,.5px -1px #fff6,-1px .5px #fff6;
       z-Index:1;
       border-radius: .4em;
       background-color: #0000;
       width:100%;
     }
     .Pager__cursor-active {
       background: #8884;
     }
     .Pager__bookmark {
       /* drawn as a file-folder tab poking out from under the page: see buildBookmarks */
       position:absolute;
       box-shadow: 1px 2px 3px #0009; /* cast on the pager, lit from the top left like the layout */
     }
     .Pager--hidden .Pager__cursor,
     .Pager--hidden .Pager__bookmark { visibility: hidden; }`);

  static id = 0;
  static width = 45 / _smallScreen_; // px

  elm = helm(
    `<div data-tag="pager" class="Pager" translate="no" data-gb="turning-pages">
        <div data-tag="cursor" class="Pager__cursor"></div>
     </div>`
  );

  constructor(position, pnFunc, toPn = (pn) => pn) {
    // position is one of "left", "right", "top", "bottom"
    // @pnFunc(numbers) returns the page number this pager stands for, i.e. the page
    // at its end of the layout. The cursor shows it, and sits at its position, s.t.
    // a pager for the rightmost page doesn't sit at the leftmost page's position.
    // Outside 1..pgCount there's no page at that end, and the cursor shows a dot.
    // @toPn(pn) converts this pager's page number to the layout's pn, when the
    // user drags the cursor to a page
    Object.assign(this, dataIndex("tag", this.elm));
    this.pnFunc = pnFunc;
    this.toPn = toPn;
    this.position = position;
    this.props = ["left", "right"].includes(position) ? NORMAL_PROPS : ORTHO_PROPS;
    let { WIDTH, HEIGHT } = this.props;
    this.pager.style[WIDTH] = this.cursor.style[WIDTH] = this.cursor.style[HEIGHT] = Pager.width + "px";
    this.pager.style[HEIGHT] = "100%";
    if (position == "left") this.pager.style.left = 0;
    else if (position == "right") this.pager.style.right = 0;
    else if (position == "top") this.pager.style.top = 0;
    else if (position == "bottom") this.pager.style.bottom = 0;
    this.bMarkTimer = new Schedule();
    this.cursorBackground = cssIndex("Pager", ".Pager__cursor", "background-color");
    this.ptrMsgBackground = cssIndex("ptrMsg", ".ptrMsg", "background-color");
    this.pnListener = listen(_body_, "NUMBERS", (e) => {
      if (e.detail.sender === this) return;
      this.buildCursor();
    });

    this.bookmarkListener = listen(_body_, ["BOOKMARK"], (e) => this.buildBookmarks());
    this.pointerListener = listen(this.elm, "pointerdown", (e) => this.onDown(e));
    this.resizeObserver = new ResizeObserver(() => this.buildCursor());
    this.resizeObserver.observe(this.pager);

    this.buildBookmarks();
  }

  destructor() {
    // Called when containing layout is about to be removed from dom.
    this.resizeObserver.disconnect();
    this.bMarkTimer.cancel(); // A long press under way mustn't bookmark after the pager is gone.
    unlisten(this.pnListener, this.bookmarkListener, this.pointerListener);
  }

  setHidden(hidden, narrowWidthPx) {
    let { WIDTH } = this.props;
    this.pager.style[WIDTH] = (hidden ? narrowWidthPx : Pager.width) + "px";
    this.pager.classList.toggle("Pager--hidden", hidden);
  }

  build() {
    this.buildCursor();
    this.buildBookmarks();
  }

  buildCursor() {
    let { HEIGHT, WIDTH, TOP } = this.props;
    let pagerBox = getBox(this.pager);
    let cursorHeight = pagerBox[WIDTH]; // cursor height matches pager width
    this.cursor.style[HEIGHT] = cursorHeight + "px";
    this.cursor.style.lineHeight = this.cursor.style.fontSize ;
    // The cursor is centered on its page's band (see cursorTop).  Its Position is expressed as a percentage
    // so that when a layout is scaled by adjusting the font size of its pz element, the pager position will
    // automatically adjust.
    let pgCount = _score_.pgs.length;
    let pn = this.pnFunc(_score_.numbers);
    let posPn = clamp(pn, 1, pgCount); // with no page at its end, sit at the end page
    let topPx = Pager.cursorTop(posPn, pgCount, pagerBox[HEIGHT], cursorHeight);
    this.cursor.style[TOP] = 100 * topPx / pagerBox[HEIGHT] + "%";
    let bkCl = _score_.pgs[pn - 1]?.bookmark;
    this.cursor.style.color = bkCl || "";
    this.showPn(pn, this.cursor);
  }

  static cursorTop(pn, pgCount, pagerHeight, cursorHeight) {
    // The cursor's top (px) for page @pn: centered on the page's band, i.e. the 1/pgCount
    // of the pager's height where buildBookmarks draws its bookmark, so the page number
    // lines up with the bookmark beside it. Kept inside the pager: when bands are shorter
    // than the cursor, the first and last few pages' cursors sit at the pager's ends.
    let center = (pn - 0.5) * pagerHeight / pgCount;
    return clamp(center - cursorHeight / 2, 0, pagerHeight - cursorHeight);
  }

  showPn(pn, div) {
    // show page number @pn in @div, or a dot if there's no such page
    if (pn < 1 || pn > _score_.pgs.length) div.textContent = "\u2219";
    else pnToDiv(pn, div);
  }

  buildBookmarks() {
    let { LEFT, HEIGHT, TOP, WIDTH } = this.props;
    for (let elm of [...this.elm.children]) if (elm.dataset.tag == "bookmark") elm.remove();
    let pgCount = _score_.pgs.length;
    let pgSpan = 100 / pgCount;
    // bookmarks for positions right and bottom are on opposite side of those for left and top
    let leftPercent = ["left", "top"].includes(this.position) ? 70 : -10;
    // Each bookmark looks like a file-folder tab: its free end (toward the pager's outer
    // edge, i.e. toward this.position) is rounded and catches the light; the end that
    // goes under the page is square and in the page's shadow.
    let free = this.position;
    let radius = { left: ".4em 0 0 .4em", right: "0 .4em .4em 0", top: ".4em .4em 0 0", bottom: "0 0 .4em .4em" }[free];
    let sheen = `linear-gradient(to ${free}, #0004, #0000 40%, #fff2 80%, #fff5)`;
    let tabWidth = 40; // % of the pager's width
    let bg = `background-image:${sheen}`;
    if (this.rolled) {
      // On a ScrollLayout's roller, shade the tab like a cylinder (dark toward both edges,
      // lit along the top), s.t. it seems to curl around the roller from under the page.
      // The shading is in the roller's coordinates: the tab shows the slice of it under the
      // tab, so tabs on the left and right rollers share it.
      let axis = ["left", "right"].includes(free) ? "right" : "bottom";
      let cylinder = `linear-gradient(to ${axis}, #0007, #0000 35%, #fff3 50%, #0000 65%, #0007)`;
      let size = 100 * 100 / tabWidth + "%"; // the roller's girth, as % of the tab's width
      let pos = 100 * leftPercent / (100 - tabWidth) + "%"; // s.t. the slice starts at leftPercent
      bg = `background-image:${cylinder};` + (axis == "right"
        ? `background-size:${size} 100%;background-position:${pos} 0`
        : `background-size:100% ${size};background-position:0 ${pos}`);
    }
    // Inset each tab from both ends of its page's band, s.t. bookmarks on consecutive
    // pages read as separate tabs. (At most a quarter of the band, for long scores.)
    let inset = `min(2px, ${pgSpan / 4}%)`;

    _score_.pgs.forEach((pg, i) => {
      if(!pg.bookmark) return;
      let elm = helm(
        `<div data-tag="bookmark" class="Pager__bookmark"
         style="${TOP}:calc(${i * pgSpan}% + ${inset});
           ${HEIGHT}:calc(${pgSpan}% - 2 * ${inset});${WIDTH}:${tabWidth}%;${LEFT}:${leftPercent}%;
           border-radius:${radius};${bg}"></div>`
      );
      elm.style.backgroundColor =
        typeof pg.bookmark == "string" && CSS.supports("color", pg.bookmark)
          ? pg.bookmark : "#ff0000";
      this.elm.append(elm);
    });
  }

  onDown(e) {
    e.taken = true ;
    e.stopImmediatePropagation(); // don't let event propagate to the layout
    let drag = new Drag(e) ;
    let { TOP, WIDTH, HEIGHT, CLIENTX, CLIENTY, X, Y } = this.props;
    let { cursor, pager } = this;
    let pgCount = _score_.pgs.length;
    let cursorBox = getBox(cursor);
    let pagerBox = getBox(pager);
    pager.setPointerCapture(e.pointerId);
    cursor.classList.add("Pager__cursor-active");

    // dragPn: the page under the cursor, which is this pager's page number (not
    // necessarily the layout's pn: see toPn)
    let dragPn = clamp(this.pnFunc(_score_.numbers), 1, pgCount);
    // A long press that bookmarks, and leaves pn as it was, isn't also a page change: no page
    // flip after it.
    let pnWas = _score_.numbers.pn, marked = false;
    // display:block (overriding .floatingMsg's flex): the page number is drawn with
    // zero-advance Bravura time-sig glyphs whose ink overflows the box; iOS/WebKit
    // clips that overflow inside a flex item, so the readout shows blank. Block layout
    // paints it (same as the cursor, which is why the cursor renders fine).
    let ptrDiv = ptrMsg(e, (e,div) => this.showPn(dragPn, div) && false, `width: ${cursor.style.width};display:block;text-align:center;`);
    let prevPos = e[CLIENTY];
    // center: the point the drag moves, which picks the page whose band it's in. The
    // cursor is centered on it, but kept inside the pager, s.t. every page is reachable.
    let center = clamp(e[CLIENTY] - pagerBox[Y], 0, pagerBox[HEIGHT]);
    let cursorOffset = pagerBox[Y] + cursorBox.height ;

    let setCursor = (clientPos, delta) => {
      let dPos = clientPos - prevPos ;
      prevPos = clientPos;
      let t = Math.max(0, delta / pagerBox[WIDTH] - 0.5);
      let unitsPerPx = pgCount / pagerBox[HEIGHT];
      let sensitivity = 1 + t * unitsPerPx * _sliderPrecision_;
      center = clamp(center + dPos / sensitivity, 0, pagerBox[HEIGHT]);
      cursor.style[TOP] = clamp(center - cursorBox[HEIGHT] / 2, 0, pagerBox[HEIGHT] - cursorBox[HEIGHT]) + "px";
      // pn calculation will equal pgCount at last pixel of slider, so we need Math.min
      dragPn = Math.min(Math.floor(pgCount * center / pagerBox[HEIGHT]) + 1, pgCount);
      _score_.numbers.pn = clamp(this.toPn(dragPn), 1, pgCount);
      // are we at a bookmark?
      let bkCl = _score_.pgs[dragPn - 1].bookmark;
      cursor.style.color = bkCl || "";
      ptrDiv.style.backgroundColor = bkCl || "";
      ptrDiv.style.color = bkCl ? contrastColor(bkCl) : "";
      clearChildren(cursor);
      clearChildren(this.cursor);
      this.showPn(dragPn, this.cursor);
    };

    setCursor(e[CLIENTY], 0) ;

    this.bMarkTimer.run(_gs_, () => {
      marked = true;
      let pg = _score_.pgs[dragPn - 1];
      if (pg.bookmark) {
        pg.bookmark = null;
        cursor.style.color = "";
        ptrDiv.style.backgroundColor = "";
        ptrDiv.style.color = "";
      }
      else {
        let bkCl = pg.bookmark = nextBkColor(pg);
        cursor.style.color = bkCl;
        ptrDiv.style.backgroundColor = bkCl;
        ptrDiv.style.color = contrastColor(bkCl);
      }
      _body_.dispatchEvent(new CustomEvent("BOOKMARK"));
    });

    let mv = listen(pager, "pointermove", (emv) => {
      drag.mv(emv) ;
      if(drag.moved) this.bMarkTimer.cancel();
      setCursor(emv[CLIENTY], Math.abs(emv[CLIENTX] - cursorBox[X] - cursorBox[WIDTH]/2));
    });

    listen(pager, "pointerup", (eup) => {
        setCursor(eup[CLIENTY], Math.abs(eup[CLIENTX] - cursorBox[X] - cursorBox[WIDTH]/2));
        unlisten(mv);
        // A tap (no drag, no long press) on pages thinner than a finger (~40px) goes to the nearest bookmark within a finger
        let band = pagerBox[HEIGHT] / pgCount, dist = (i) => Math.abs((i + .5) * band - center);
        let bk = _score_.pgs.map((pg, i) => pg.bookmark ? i : -1).filter((i) => i >= 0).sort((a, b) => dist(a) - dist(b))[0];
        if (!drag.moved && performance.now() < this.bMarkTimer.runTime && band < 40 && bk != null && dist(bk) < 40) _score_.numbers.pn = clamp(this.toPn(bk + 1), 1, pgCount);


        this.cursor.classList.remove("Pager__cursor-active");
        this.bMarkTimer.cancel();
        this.buildCursor();
        if (!marked || _score_.numbers.pn != pnWas) _body_.dispatchEvent(new CustomEvent("NUMBERS", { detail: {sender:this, tag:"pn" }}));
      },
      { once: true }
    );
  }
}

// Per-theme layout CSS vars (recto/verso backgrounds, border, gradient overlay, roll cap color)
let rectoWarm = "url('data:image/svg+xml;base64,ICAgICAgPHN2ZyB3aWR0aD0nM2VtJyBoZWlnaHQ9JzNlbScgdmlld0JveD0nMCAwIDEwMCAxMDAnIHhtbG5zPSdodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2Zyc+CiAgICAgICAgPGZpbHRlciBpZD0ncGFwZXJGaWx0ZXInPgogICAgICAgICAgPGZlVHVyYnVsZW5jZSB0eXBlPSJmcmFjdGFsTm9pc2UiIGJhc2VGcmVxdWVuY3k9JzAuNScgCiAgICAgICAgICAgcmVzdWx0PSdub2lzZScgbnVtT2N0YXZlcz0iNCIgc3RpdGNoVGlsZXM9J3N0aXRjaCcgc2VlZD0nNDInLz4KICAgICAgICAgIDxmZUNvbG9yTWF0cml4IGluPSdub2lzZScgdHlwZT0nc2F0dXJhdGUnIHZhbHVlcz0nMCcvPgogICAgICAgICAgPGZlQ29tcG9uZW50VHJhbnNmZXI+CiAgICAgICAgICAgIDxmZUZ1bmNBIHR5cGU9J2xpbmVhcicgc2xvcGU9JzAuMycgaW50ZXJjZXB0PScwLjUnLz4KICAgICAgICAgICAgPC9mZUNvbXBvbmVudFRyYW5zZmVyPgogICAgICAgICAgICA8ZmVDb21wb3NpdGUgaW4yPSdTb3VyY2VHcmFwaGljJyBvcGVyYXRvcj0nbXVsdGlwbHknIHJlc3VsdD0ndGV4dHVyZWQnLz4KICAgICAgICAgIDwvZmlsdGVyPiAgCiAgICAgICAgICA8cmVjdCB3aWR0aD0nMTAwJScgaGVpZ2h0PScxMDAlJyBmaWxsPScjQ0Q4NTNGJyBmaWx0ZXI9J3VybCgjcGFwZXJGaWx0ZXIpJy8+CiAgICAgICAgPC9zdmc+')";
let versoWarm = "url('data:image/svg+xml;base64,ICA8IS0tIGxlYXRoZXItd29ybi1hbWJlci5zdmcgLS0+CiAgPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij4KICAgIDxkZWZzPgogICAgICA8ZmlsdGVyIGlkPSJsZWF0aGVyV2VhciIgY29sb3ItaW50ZXJwb2xhdGlvbi1maWx0ZXJzPSJzUkdCIj4KICAgICAgICA8IS0tIGxhcmdlIG9yZ2FuaWMgZ3JhaW4gcGF0dGVybiAtLT4KICAgICAgICA8ZmVUdXJidWxlbmNlIHR5cGU9ImZyYWN0YWxOb2lzZSIKICAgICAgICAgIGJhc2VGcmVxdWVuY3k9IjAuMjMiIG51bU9jdGF2ZXM9IjMiIHNlZWQ9IjgiCiAgICAgICAgICBzdGl0Y2hUaWxlcz0ic3RpdGNoIiByZXN1bHQ9Im5vaXNlIi8+CiAgICAgICAgPGZlQ29sb3JNYXRyaXggaW49Im5vaXNlIiB0eXBlPSJtYXRyaXgiCiAgICAgICAgICB2YWx1ZXM9IjEuNyAwIDAgMCAwCiAgICAgICAgICAgICAgICAgIDAgMS43IDAgMCAwCiAgICAgICAgICAgICAgICAgIDAgMCAxLjcgMCAwCiAgICAgICAgICAgICAgICAgIDAgMCAwIDEgMCIgcmVzdWx0PSJjb250cmFzdCIvPgogICAgICAgIDxmZURpZmZ1c2VMaWdodGluZyBpbj0iY29udHJhc3QiCiAgICAgICAgICBzdXJmYWNlU2NhbGU9IjIuOCIgZGlmZnVzZUNvbnN0YW50PSIxLjE1IgogICAgICAgICAgbGlnaHRpbmctY29sb3I9IiNmZmY5ZTAiIHJlc3VsdD0ibGl0Ij4KICAgICAgICAgIDxmZURpc3RhbnRMaWdodCBhemltdXRoPSIyMzAiIGVsZXZhdGlvbj0iNTUiLz4KICAgICAgICA8L2ZlRGlmZnVzZUxpZ2h0aW5nPgogICAgICAgIDxmZUJsZW5kIGluPSJjb250cmFzdCIgaW4yPSJsaXQiIG1vZGU9Im11bHRpcGx5IiByZXN1bHQ9ImdyYWluIi8+CiAgICAgIDwvZmlsdGVyPgogICAgPC9kZWZzPgogICAgPHJlY3Qgd2lkdGg9IjEyOCIgaGVpZ2h0PSIxMjgiIGZpbGw9IiNmODhhMmQiLz4KICAgIDwhLS0gdGV4dHVyZSBvdmVybGF5IC0tPgogICAgPHJlY3Qgd2lkdGg9IjEyOCIgaGVpZ2h0PSIxMjgiIGZpbHRlcj0idXJsKCNsZWF0aGVyV2VhcikiIG9wYWNpdHk9IjAuMjgiLz4KICA8L3N2Zz4KICA=')";

css("layout-themes", `
  :root {
    --recto: ${Layout.recto};
    --verso: ${ScrollLayout.verso};
    --layout-gradient: linear-gradient(145deg, #ffffff0a 0%, #00000055 100%);
    --layout-border-color: #222;
    --roll-cap-color: #181818;
  }
  [data-theme="Light"] {
    --recto: ${rectoWarm};
    --verso: ${versoWarm};
    --layout-gradient: linear-gradient(145deg, #f958 0%, #A748 100%);
    --layout-border-color: #8B4513;
    --roll-cap-color: #8B4513;
  }
  [data-theme="Dark"] {
    --roll-cap-color: #8a8a8a; /* the default, near-black, vanishes into Dark's background */
  }
  [data-scroll-orient="h"] .ScrollLayout__roll {
    box-shadow: 0 -3px 0 var(--roll-cap-color), 0 3px 0 var(--roll-cap-color);
  }
  [data-scroll-orient="v"] .ScrollLayout__roll {
    box-shadow: -3px 0 0 var(--roll-cap-color), 3px 0 0 var(--roll-cap-color);
  }
`);
