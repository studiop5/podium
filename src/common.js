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

export {
  docUrl,
  animate,
  animateStop,
  animMs,
  setAnimScale,
  css,
  cssIndex,
  dialog,
  Drag,
  dragScroll,
  ItemDrag,
  Schedule,
  schedule,
  clamp,
  helm,
  dataIndex,
  clearChildren,
  delay,
  delayMs,
  pxToEm,
  fontMap,
  fontUnmap,
  getBox,
  hide,
  iconSvg,
  svgWrap,
  inflate,
  listen,
  pnToDiv,
  pnToHtml,
  noTranslate,
  pnToString,
  reflow,
  rotatePoint,
  ptrMsg,
  sleep,
  Surface,
  unlisten,
  strToHash,
  toast,
  ButtonGroup,
  SliderGroup,
  TabView,
  ColorPicker,
  mergeRecent,
  numb,
  numbed,
};
import { iconPaths } from "./icon.js";
// -skip

// Replacement for replaceWith that propogates dataset.tag and
// returns the new element.
Element.prototype["replace"] = function(newElm) {
  this.replaceWith(newElm);
  if(this.dataset.tag) newElm.dataset.tag = this.dataset.tag;
  return newElm;
}

// properties defined on the window "global" namespace
// are distinguished using the convention of leading+trailing underscores:

// window._menu_  // defined in main.js
window._podiumVersion_ = "3.0.0";
window._body_ = document.body;
window._lastTarget_ = null; // last touched .pz element, excluding EditPanel
// window._smallScreen_: what sizes, margins and text are divided by to fit a small screen: 1 when
// the screen's shorter side is 720 css px or more (desktops, laptops, most tablets), rising to 1.6
// at 400 (a phone). The screen's, not the window's: a small window on a big screen is seen from as
// far away. Read once, at load.
window._smallScreen_ = 1 + .6 * clamp((720 - Math.min(screen.width, screen.height)) / 320, 0, 1);
window._gs_ = 618; // golden section (reciprocal) msec (.618 seconds)
window._gsgs_ = (_gs_ * _gs_) / 1000; // shorter golden section!
// window._animScale_: the factor on every animation's duration, always 1 in normal use. Loading
// pod.html?anim=0 (or 0.5...) sets it from the start, for testing the app with little or no
// animation (to find where animation is the only cue that something happened). Remove this when
// a setting, or e-ink detection, sets the scale instead.
let animParam = parseFloat(new URLSearchParams(location.search).get("anim"));
setAnimScale(animParam >= 0 ? animParam : 1);
window._sliderPrecision_ = 4; // sensitivity multiplier for slider/pager precision mode
window._zTop_ = 300; // continuously incrementing z-index counter for panels, menu, surfaces
window._mobile_ = window.matchMedia('(pointer: coarse)').matches;
window._msPerObj_ = 1; // for pdf printing, see score.toPdf()
window._pxPerEm_ = 25; // initial document.body's font size value: defines pixels in 1 em
window._Score_ = null; // current active score class (assigned in score.js)
window._score_ = null; // current active score instance
window._FileSrc_ = null; // base file source class (assigned in file.js)
window._CachedSrc_ = null; // base cached source class (assigned in file.js)
window._maxRecent_ = 72;      // SymbolsPanel recent-list size (multiple of 6); see mergeRecent below
window._recentSelectPts_ = 1; // points awarded when a symbol is selected in the panel
window._recentInsertPts_ = 4; // points awarded when a symbol is inserted into the score (4:1 ratio
                               // ensures symbols you actually use dominate over ones merely browsed)
window._voidFunc_ = () => {};
window._curtain_ = null; // set in class Curtain below: used to dim the screen
window._svgId_ = 0; // continuously incrementing counter: uniquifies ids in embedded icon svg markup

// svg texture used for all draggable elements
let panSvgWarm =
  // Note: you must escape second / in a url, otherwise builder.py will parse
  // them as comments.
  "url('data:image/svg+xml;base64," + btoa(`
      <svg width='3em' height='3em' viewBox='0 0 175 175' xmlns='http:/\/www.w3.org/2000/svg'>
        <filter id='noiseFilterWarm'>
          <feTurbulence type='turbulence' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/>
          <feComponentTransfer>
            <feFuncA type='linear' slope='0.3'/>
          </feComponentTransfer>
        </filter>
        <g><rect width='100%' height='100%' filter='url(#noiseFilterWarm)'/></g>
      </svg>`) +
  "')";

let panSvgCool =
  "url('data:image/svg+xml;base64," + btoa(`
      <svg width='3em' height='3em' viewBox='0 0 175 175' xmlns='http:/\/www.w3.org/2000/svg'>
        <filter id='noiseFilter'>
          <feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/>
          <feColorMatrix type='matrix' values='0.30 0.30 0.30 0 -0.07
                                               0.30 0.30 0.30 0 -0.03
                                               0.30 0.30 0.30 0  0.20
                                               0    0    0    0  0.27'/>
        </filter>
        <g><rect width='100%' height='100%' filter='url(#noiseFilter)'/></g>
      </svg>`) +
  "')";

let panSvgDark =
  "url('data:image/svg+xml;base64," + btoa(`
      <svg width='3em' height='3em' viewBox='0 0 175 175' xmlns='http:/\/www.w3.org/2000/svg'>
        <defs>
          <filter id='noiseFilterDark'>
            <feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/>
            <feComponentTransfer>
              <feFuncA type='linear' slope='0.3'/>
            </feComponentTransfer>
          </filter>
          <filter id='glowFilter'>
            <feGaussianBlur stdDeviation='2' result='blur'/>
            <feComponentTransfer in='blur' result='glow'>
              <feFuncA type='linear' slope='1.5' intercept='0.2'/>
            </feComponentTransfer>
            <feMerge>
              <feMergeNode in='glow'/>
              <feMergeNode in='SourceGraphic'/>
            </feMerge>
          </filter>
        </defs>
        <rect width='100%' height='100%' fill='#ffffff05' filter='url(#glowFilter)'/>
        <rect width='100%' height='100%' filter='url(#noiseFilterDark)'/>
      </svg>`) +
  "')";


// css helpers:
// Podium uses css extensively, but does not use css files: other than some common css definitions,
// css is defined within the javascript classes that use it by calling the css(...) function to
// inject a stylesheet into the dom.

function cssIndex(name = null, selector = null, key = null) {
  // return information about a named stylesheet defined with css() (defined below)
  // @name when none, return all styleSheets, otherwise if
  // @selector is none, return the named stylesheet, else return the value of
  // @key in the selector of the named stylesheet
  let sheets = document.styleSheets;
  if (!name) return sheets;
  for (let sheet of sheets) {
    if (sheet.ownerNode.dataset.style == name) {
      if (!selector) return sheet;
      for (let rule of sheet.rules) {
        if (rule.selectorText == selector)
          return new RegExp(`${key}: ([^;]*);`).exec(rule.cssText)[1];
      }
    }
  }
}

let css = (name, rules) => {
  // define a named css style sheet
  document.head.insertAdjacentHTML(
    "beforeend",
    `<style data-style="${name}">` + rules + "</style>"
  );
  return cssIndex(name);
};


css( // common css declarations.
  "common", `

  :root {
    /* Layout & Structure */
    --border-radius: .4em;
    --border: .1em solid white;

    /* Light theme colors */
    --body-bg: #b8b8b8;
    --pan-texture: ${panSvgCool};
    --body-vignette: radial-gradient(ellipse at 50% 45%, transparent 30%, #00000021 100%);

    /* Typography */
    --body-font-family: Inter, sans-serif;
    --body-font-weight: 400;
    --body-letter-spacing: normal;
    --body-line-height: 1.2;
    --body-color: #1f2328;

    /* Shadows */
    --body-shadow: drop-shadow(.1em .125em .2em #6668);
    --panel-shadow: drop-shadow(.08em .1em .2em #0006);
    --layout-shadow: .25em .25em 1.5em #888;

    /* Menu colors */
    --menu-cell-bg: radial-gradient(#d2d7e1e0 0%, #c3cddccc 50%, #aab2c3c7 100%);
    --menu-cell-selected-bg: radial-gradient(#ebeef5eb 0%, #d2dae8e0 100%);
    --menu-cell-active-bg: radial-gradient(#fafcfff2 0%, #e1e8f5e6 100%);
    --menu-disk-bg: radial-gradient(#cdd4e1d9 0%, #bec8dac7 60%, #a5afc3bf 100%);
    --menu-grip-bg: #b8b8b8;
    --menu-grip-selected-bg: #b0b0b0;
    --menu-panel-indicator: #a8a8a8;
    --menu-panel-indicator-highlight: #fff2;
    --menu-panel-indicator-shadow: #0001;
    --menu-icon-color: #333;
    --menu-drawer-front: #e8e8e8;
    --menu-cell-box-shadow: none;
    --menu-grip-shadow: drop-shadow(-0.08em -0.1em 0.15em #fff6)
                        drop-shadow(0.1em 0.12em 0.2em #8884);
    --menu-grip-box-shadow: -0.2em -0.2em 0.4em #888c inset,
                            0.2em 0.2em 0.4em #aaa4 inset;
    --menu-disk-shadow: none;

    --link-color: blue;

    /* Panel colors */
    --panel-bg: #c8d0deed;
    --panel-header-bg: #b8b8b8;
    --panel-header-selected-bg: #b0b0b0;
    --panel-inset-shadow: 0.15em 0.15em 0.35em #ffffff8c inset,
                          -0.15em -0.15em 0.35em #00000024 inset;

    /* Slider colors */
    --slider-indicator: #666;
    --slider-indicator-active: var(--accent);
    --slider-slot: #7e8796;
    --slider-slot-shadow: inset 0 .05em .1em #0006, 0 .05em 0 #fff9;

    /* Accent: selected/active details (slider fill, fader index while moving) */
    --accent: #2f6fbf;
    /* Muted text, e.g. the labels in a label/value list, and section headings */
    --label-color: #4f5866;
    /* a slider's value; in the grey themes the muted label is too close to the text color,
       so weight does the work */
    --value-weight: 600;

    /* ButtonGroup buttons: tiles like the menu's cells; "on" is lit like a selected cell.
       (Backgrounds are always images, s.t. a toggle button can layer its arrows on top.) */
    --button-bg: radial-gradient(#dce2ecf2 0%, #c8d1e0e6 60%, #b2bbcce6 100%);
    --button-on-bg: radial-gradient(#fcfdfffa 0%, #e4eaf6f2 100%);
    --button-shadow: 0 .05em .1em #0002, inset 0 .05em 0 #fff8;
    --button-on-shadow: inset 0 .05em .15em #0003;
    --slider-knob-bg: #b8b8b8;
    --slider-knob-selected-bg: #b0b0b0;
    --slider-knob-shadow: 0.1em 0.1em 0.2em #fff2 inset,
                          -0.1em -0.1em 0.2em #0001 inset,
                          0.1em 0.125em 0.2em #6668;

    /* Select dropdown colors */
    --select-option-bg: #fff;
    --select-option-text: #333;

    /* Text shadow for contrast */
    --text-shadow-contrast: 0 0 0.2em #ffffff80, 1px 1px 1px #ffffff4c;

    /* Color palette */
    --color-primary: #4a90e2;
    --color-primary-active: #3a7bc8;
    --color-surface: #f5f5f5;
    --color-surface-selected: #e8e8e8;
    --color-accent: #aaa;
    --color-text: #333333;
    --color-text-secondary: #666666;
    --color-text-muted: #999999;
    --color-border: #dddddd;
    --color-border-light: #eeeeee;
    --color-shadow: #0000001a;
    --color-shadow-strong: #0003;
    --color-background-overlay: #ffffffe6;

    /* Spacing system */
    --spacing-xs: 0.25em;
    --spacing-sm: 0.5em;
    --spacing-md: 1em;
    --spacing-lg: 1.5em;
    --spacing-xl: 2em;

    /* Typography */
    --font-size-xs: 0.75em;
    --font-size-sm: 0.875em;
    --font-size-base: 1em;
    --font-size-lg: 1.125em;
    --font-size-xl: 1.25em;
    --line-height-tight: 1.25;
    --line-height-base: 1.5;
    --line-height-loose: 1.75;

    /* Transitions (--anim: see setAnimScale) */
    --transition-fast: calc(150ms * var(--anim)) ease;
    --transition-normal: calc(300ms * var(--anim)) ease;
    --transition-slow: calc(500ms * var(--anim)) ease;

    /* Z-index layers */
    --z-base: 1;
    --z-dropdown: 10;
    --z-sticky: 20;
    --z-menu: 100;
    --z-modal: 1000;
    --z-toast: 9000;
    --z-shade: 9001;
    --z-curtain: 9002;
    --z-topmost: 9003;

    mark {
     background:black;
     color: white;
     border-radius: .12em;
}


  }

  /* Dark theme */
  [data-theme="Dark"] {
    --body-bg: #1a1a1a;
    --pan-texture: ${panSvgDark};
    --link-color: #6fa8ff; /* blue is unreadable on dark grey */
    --body-vignette: radial-gradient(ellipse at 50% 45%, transparent 20%, #00000073 100%);

    /* Typography - dark theme */
    --body-font-family: Inter, sans-serif;
    --body-font-weight: 400;
    --body-letter-spacing: normal;
    --body-line-height: 1.2;
    --body-color: #e5e5e5;

    --color-surface: #2e2e2e;
    --color-surface-selected: #4a4a4a;
    --color-text: #e5e5e5;
    --color-text-secondary: #a8a090;
    --color-text-muted: #808080;
    --color-accent: #b8a890;
    --color-border: #404040;
    --color-border-light: #353535;
    --color-shadow: #0000004c;
    --color-shadow-strong: #00000080;
    --color-background-overlay: #000000b2;
    --body-shadow: drop-shadow(.1em .125em .2em #000a);
    --panel-shadow: drop-shadow(.08em .1em .2em #000c);
    --layout-shadow: .25em .25em 1.5em #000;

    /* Menu colors - dark theme */
    --menu-cell-bg: linear-gradient(135deg, #383838 0%, #2e2e2e 100%);
    --menu-cell-selected-bg: #404040;
    --menu-cell-active-bg: #888;
    --menu-disk-bg: linear-gradient(135deg, #3a3a3a 0%, #303030 100%);
    --menu-grip-bg: #2e2e2e;
    --menu-grip-selected-bg: #404040;
    --menu-panel-indicator: #a0a0a0;
    --menu-panel-indicator-highlight: #fff3;
    --menu-panel-indicator-shadow: #0002;
    --menu-icon-color: #e5e5e5;
    --menu-drawer-front: #404040;
    --menu-cell-box-shadow: -0.15em -0.15em 0.3em #0004 inset,
                            0.15em 0.15em 0.3em #fff1 inset,
                            2px 2px 3px #ffffff0f,
                            -3px -3px 6px #000000a6;
    --menu-grip-shadow: drop-shadow(3px 3px 4px #ffffff14)
                        drop-shadow(-4px -4px 8px #000000b2);
    --menu-grip-box-shadow: -0.2em -0.2em 0.4em #0005 inset,
                            0.2em 0.2em 0.4em #fff2 inset;
    --menu-disk-shadow: drop-shadow(2px 2px 3px #ffffff0f)
                        drop-shadow(-3px -3px 6px #000000a6);

    /* Panel colors - dark theme */
    --panel-bg: #2e2e2e;
    --panel-header-bg: #2c2c2c;
    --panel-header-selected-bg: #404040;
    --panel-inset-shadow: -0.15em -0.15em 0.3em #0004 inset,
                          0.15em 0.15em 0.3em #fff1 inset;

    /* Slider colors - dark theme */
    --slider-indicator: #555;
    --slider-indicator-active: var(--accent);
    --slider-slot: #141414;
    --slider-slot-shadow: inset 0 .05em .15em #000c, 0 .05em 0 #fff1;

    --accent: #d8b37a;
    --label-color: #a8a090;
    --value-weight: normal; /* the tan label already stands apart */

    --button-bg: linear-gradient(135deg, #3a3a3a 0%, #303030 100%);
    --button-on-bg: linear-gradient(135deg, #565656 0%, #4a4a4a 100%);
    --button-shadow: 0 .05em .15em #000a, inset 0 .05em 0 #fff1;
    --button-on-shadow: inset 0 .05em .15em #0008;
    --slider-knob-bg: #2c2c2c;
    --slider-knob-selected-bg: #404040;
    --slider-knob-shadow: 0.1em 0.1em 0.2em #fff1 inset,
                          -0.1em -0.1em 0.2em #0003 inset,
                          0.1em 0.125em 0.2em #000a;

    /* Select dropdown colors - dark theme */
    --select-option-bg: #1a1a1a;
    --select-option-text: #e5e5e5;

    /* Text shadow for contrast - dark theme */
    --text-shadow-contrast: 0 0 0.3em #000c;
  }


  /* Light theme (original neutral grey/amber) */
  [data-theme="Light"] {
    --body-bg: #efefef;
    --pan-texture: ${panSvgWarm};

    /* Menu colors - warm theme */
    --menu-cell-bg: radial-gradient(#c9c9c9 45%, #ccc 66%, #b4b4b4 72%);
    --menu-cell-selected-bg: radial-gradient(#aaa 25%, #fff 100%);
    --menu-cell-active-bg: radial-gradient(#fff 64%, #ccc 73%);
    --menu-disk-bg: radial-gradient(#888, #c9c9c9 25%, #ccc 58%, #b4b4b4 75%);
    --menu-cell-box-shadow: none;
    --menu-grip-shadow: drop-shadow(-0.08em -0.1em 0.15em #fff6)
                        drop-shadow(0.1em 0.12em 0.2em #8884);
    --menu-grip-box-shadow: -0.2em -0.2em 0.4em #888c inset,
                            0.2em 0.2em 0.4em #aaa4 inset;
    --menu-disk-shadow: none;

    /* Panel colors - warm theme */
    --panel-bg: #c8c8c8;
    --panel-inset-shadow: 0.15em 0.15em 0.3em #fff3 inset,
                          -0.15em -0.15em 0.3em #0002 inset;

    --slider-indicator: #777;
    --slider-indicator-active: var(--accent);
    --slider-slot: #8f8f8f;
    --slider-slot-shadow: inset 0 .05em .1em #0007, 0 .05em 0 #fff8;

    --accent: #9a4a17; /* the Light layouts' saddle brown */
    --label-color: #50555b;

    --button-bg: radial-gradient(#d2d2d2 45%, #cdcdcd 70%, #bdbdbd 100%);
    --button-on-bg: radial-gradient(#ffffff 60%, #e6e6e6 100%);
    --button-shadow: 0 .05em .1em #0003, inset 0 .05em 0 #fff6;
    --button-on-shadow: inset 0 .05em .15em #0003;
  }

  body {
    font-family: var(--body-font-family);
    font-weight: var(--body-font-weight);
    letter-spacing: var(--body-letter-spacing);
    line-height: var(--body-line-height);
    color: var(--body-color);
    margin: 0;
    padding: 0;
    background-color: var(--body-bg);
    background-image: var(--body-vignette);
    height: 100svh; /* small (min) viewport height */
    width: 100lvw;  /* large (max) viewport width */
    position:fixed;
    font-size: ${_pxPerEm_}px;
    left:0;
    top:0;
    user-select: none;
    touch-action: none;
  }

  a {
    text-decoration-skip-ink: none;
  }
  *:not(input):not(textarea) {
    -webkit-user-select: none;  /* disable selection/Copy of UIWebView */
    -webkit-touch-callout: none; /* disable the IOS popup when long-press on a link */
    -webkit-tap-highlight-color: transparent; /* iOS tap-flash; set on every element (not just keys) so delegated handlers on a container can't paint it */
  }
  hr {
    border: .12em solid white;
    margin-top: 2em;      
  }
  select {
    border-radius: var(--border-radius);
    background-color: #0000;
    color: var(--color-text);
    height:2.5em;
    font-size: var(--font-size-sm);
    margin-left: var(--spacing-md);
    margin-right: var(--spacing-md);
    margin-bottom: var(--spacing-md);
    padding: 0;
    text-align: center;
    text-align-last: center;
    display: block;
    width: calc(100% - 2em);
    box-sizing: border-box;
  }
  select option {
    background-color: var(--select-option-bg);
    color: var(--select-option-text);
  }
  input[type=color] {
    border-color: #888;
    border-radius:var(--border-radius);
  }
  .void {
    display: none !important;
  }
  /* A list scrolled by dragScroll: no scrollbar is shown, and the browser never pans it,
     as a drag scrolls it instead (see dragScroll). */
  .DragScroll {
    scrollbar-width: none;
    touch-action: none;
  }
  .DragScroll::-webkit-scrollbar {
    display: none;
  }
  .hidden {
    visibility:hidden !important;
  }
  .pz {
    /* class for root-div of elements that can be pan-zoomed by user interaction */
    position:absolute;
    width:0;
    height:0;
    display:flex;
    justify-content: space-around;
    align-items:center;
    font-size:1em;
  }
  .pz-set
    /* marker for root-div of elements that *have been* pan-zoomed by user interaction */
    {}
    a:link,a:visited, a:active {
      color:var(--link-color);
      background:inherit;
  }
  .taken
   /* marker for elements that should not be processed by main.py's Gesture class's long press action */
  {}
  .dialog {
    --link-color: blue; /* the dialog stays light grey in every theme */
    border: var(--border);
    border-radius:var(--border-radius);
    background:#ccc;
    font-size:1.2em;
    text-align:center;
    outline:none;
  }
  /* A dialog stays light grey in every theme (see .dialog), so in the other themes its buttons,
     icons and sliders take the Light theme's colors too, and a dialog looks the same in all of
     them: else in Dark the on/off buttons' dark tiles hardly differ on the light grey, and the
     slider labels fade into it */
  [data-theme="Dark"] .dialog, [data-theme="Glass"] .dialog {
    --color-text: #333;
    --color-text-muted: #999;
    --label-color: #50555b;
    --value-weight: 600;
    --accent: #9a4a17;
    --slider-indicator: #777;
    --slider-slot: #8f8f8f;
    --slider-slot-shadow: inset 0 .05em .1em #0007, 0 .05em 0 #fff8;
    --slider-knob-bg: #b8b8b8;
    --slider-knob-selected-bg: #b0b0b0;
    --slider-knob-shadow: 0.1em 0.1em 0.2em #fff2 inset, -0.1em -0.1em 0.2em #0001 inset, 0.1em 0.125em 0.2em #6668;
    --button-bg: radial-gradient(#d2d2d2 45%, #cdcdcd 70%, #bdbdbd 100%);
    --button-on-bg: radial-gradient(#ffffff 60%, #e6e6e6 100%);
    --button-shadow: 0 .05em .1em #0003, inset 0 .05em 0 #fff6;
    --button-on-shadow: inset 0 .05em .15em #0003;
    --menu-drawer-front: #e8e8e8; /* the light front of an icon, e.g. Open's drawers */
  }
  /* showModal() focuses a dialog's first link, and the browser rings it as if tabbed to */
  .dialog a { outline: none; }
  /* a dialog's settings (e.g. Merge's on/off buttons) are set off by a line from its actions,
     and a dialog's sliders (e.g. Print's First and Last) side by side: wide enough for both */
  .dialog__sliders {
    display: flex;
    gap: var(--spacing-md);
    width: min(22em, 80vw);
    margin: auto;
    white-space: nowrap;
  }
  .dialog__sliders > * { flex: 1; }
  .dialog__settings {
    padding-bottom: 1em;
    border-bottom: .1em solid #999;
  }
  /* text input fields in dialogs: */
  .dialog__textInput {
    height: 1.2em;
    position: relative;
    width:100%;
    font-size:1.2em;
    border:none;
    border-radius:var(--border-radius);
    text-align: center;
    margin-top: 1em;
    outline: none;
  }
  .fadeLeft {
    z-index: 10;
    position: absolute;
    left: 0px;
    display: inline;
    width: .5em;
    background-image: linear-gradient(to left, transparent, var(--panel-header-bg) 53%, var(--panel-header-bg));
  }
  .fadeRight {
    z-index: 1;
    position: absolute;
    right: 0px;
    display: block;
    width: .5em;
    background-image: linear-gradient(to right, transparent, var(--panel-header-bg) 53%, var(--panel-header-bg));
  }
  /* Shared styling for floating messages (toast, ptrMsg) */
  .floatingMsg {
    border-radius: var(--border-radius);
    filter: var(--panel-shadow);
    background: var(--body-bg);
    background-image: var(--pan-texture);
    color: var(--color-text);
    font-size: var(--font-size-sm);
    padding: 0.5em 0.8em;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    line-height: 1.2;
  }
  /* Center child(ren) both vert/horz */
  .centerChild {
    display:flex;
    align-items: center;
    justify-content: center;
  }
}`
);

// Make all hyperlinks open in new tab (except download links)
// listen() is a hoisted function declaration, so it's usable here at module load.
listen(document, "click", (e) => {
  let anchor = e.target.closest("a");
  if (anchor && anchor.href && !anchor.download) {
    e.preventDefault();
    window.open(anchor.href, "_blank");
  }
});


/**
class ButtonGroup
   Gui widget displaying a group of buttons as a unit.
**/

class ButtonGroup {


  static css = css(
    "ButtonGroup",
    `
    .ButtonGroup {
      display: flex;
      justify-content: center;
      gap: var(--spacing-sm);
      margin-top: var(--spacing-sm);
    }
    /* Each button is a tile like a menu cell: label over icon. An "on" button (the chosen
       one of a radio group, or an onOff that's on) is lit and pressed in. */
    .ButtonGroup__button {
      text-align: center;
      font-size: var(--font-size-sm);
      color: var(--color-text);
      flex: 0 1 auto; /* 4.5em, or wider if its label needs it */
      min-width: 4.5em;
      min-height: 3.5em;
      padding: var(--spacing-xs) var(--spacing-xs) .2em;
      box-sizing: border-box;
      white-space: nowrap;
      font-weight: 500;
      border-radius: .45em;
      background-image: var(--button-bg);
      box-shadow: var(--button-shadow);
    }
    .ButtonGroup__icon {
    }
    .ButtonGroup__button-active, .ButtonGroup__button-selected {
      background-image: var(--button-on-bg);
      box-shadow: var(--button-on-shadow);
    }
    /* the unchosen buttons of a radio group recede a little */
    .ButtonGroup__button-radio:not(.ButtonGroup__button-active) {
      color: color-mix(in srgb, var(--color-text) 75%, transparent);
    }
    /* A toggle cycles through its group's buttons, shown one at a time: a dot for each,
       the shown one filled, as in a carousel. */
    .ButtonGroup__dots {
      display: flex;
      justify-content: center;
      gap: .3em;
      margin-top: .2em;
    }
    .ButtonGroup__dot {
      width: .35em;
      height: .35em;
      border-radius: 50%;
      background: color-mix(in srgb, currentColor 30%, transparent);
    }
    .ButtonGroup__dot-on { background: currentColor; }
    .ButtonGroup__button-disabled {
      color: var(--color-text-muted);
      left: 0;
    }
   `
  );

  elm = helm(`<div  class="ButtonGroup"></div>`);
  dataIndex = null;
  handler = null;

  constructor(props, defs, handler) {
    // @props is an object that we can read and write. Usually, it will be
    // a menu cell's stash, but can contain arbitrary properties that are passed to the handler.
    // @defs is an object: { tag: { svg: iconSvgName, <<toggle:property || radio:property>>},...}
    //    note: "toggle" doesn't actually do anything...its up to the handler to change the props,
    //    then call refresh(). The handler should set the toggle value to the button's key, then
    //    call refresh.
    // @handler is called on every (well, almost every) pointerup event on a button

    this.props = props;
    this.defs = defs;
    this.elms = {};
    this.iconElms = {};
    this.handler = handler;
    for (let tag in defs) {
      let def = defs[tag];
      let { svg, radio, toggle, disabled } = def;
      let property = [radio, toggle].find((key) => key);
      let elm = helm(`
          <div data-button="${tag}" data-property="${property}" class="ButtonGroup__button">
            ${tag}<br>
            ${iconSvg(svg, { class: "ButtonGroup__icon" })}          
          </div>`);
      if (toggle) elm.classList.add("ButtonGroup__button-toggle");
      if (radio) elm.classList.add("ButtonGroup__button-radio");
      let iconElm = dataIndex("tag", elm)["iconSvg"];
      if (disabled) {
        elm.classList.add("ButtonGroup__button-disabled");
        iconElm.classList.add("ButtonGroup__button-disabled");
      }
      if (toggle) {
        let cycle = Object.keys(defs).filter((t) => defs[t].toggle == toggle);
        if (cycle.length > 1)
          elm.append(helm(`<div class="ButtonGroup__dots">${cycle.map((t) => `<div class="ButtonGroup__dot${t == tag ? " ButtonGroup__dot-on" : ""}"></div>`).join("")}</div>`));
      }
      this.elms[tag] = elm;
      this.iconElms[tag] = iconElm;
      // Add buttonElm to this.elm, unless it is a toggle for a property
      // that we've already added a button for.
      if (!toggle || !(property in dataIndex("property", this.elm)))
        this.elm.append(elm);
    }
    this.dataIndex = dataIndex("button", this.elm);
    listen(this.elm, ["pointerdown", "pointerup"], this.handle.bind(this));
    this.refresh();
    this.elm.self = this;
  }

  refresh() {
    for (let tag of Object.keys(this.defs)) {
      let { onOff, radio, toggle, disabled } = this.defs[tag];
      let elm = this.elms[tag];
      let iconElm = this.iconElms[tag];
      if (onOff != undefined) {
        if (this.props[tag]) elm.classList.add("ButtonGroup__button-active");
        else elm.classList.remove("ButtonGroup__button-active");
        continue;
      }
      let property = [onOff, radio, toggle].find((key) => key);
      if (property) {
        let itemTag = this.props[property];
        if (radio) {
          if (tag == itemTag) {
            elm.classList.add("ButtonGroup__button-active");
          } else {
            elm.classList.remove("ButtonGroup__button-active");
          }
        } else if (toggle) {
          let currentToggleElm = dataIndex("property", this.elm)[property];
          if (tag == itemTag && currentToggleElm !== elm) {
            currentToggleElm.replaceWith(elm);
            if (this.elm.isConnected) elm.animate([{ transform: "rotateY(90deg)" }, { transform: "none" }], animMs(250)); // flips over
          }
        }
      }
      if (disabled) {
        elm.classList.add("ButtonGroup__button-disabled");
        iconElm.classList.add("ButtonGroup__button-disabled");
      } else {
        elm.classList.remove("ButtonGroup__button-disabled");
        iconElm.classList.remove("ButtonGroup__button-disabled");
      }
    }
  }

  handle(e) {
    // This method is called in response to a button press:
    //   to call the user-supplied handle() function with
    //   these args:
    //   @property: if button that was clicked is part
    //      of a radio group or a toggle group, then
    //      property is the name of that group, otherwise
    //      null
    //   @tag: identifies the button that was clicked
    //   @props: the props object passed in to the constructor.
    //      Normally, this is a menu cell's stash, but can
    //      be any object.
    //   @prevTag: iff property is non null, then the previous
    //      value (i.e. tag) of the property
    e.taken = true;
    let path = e.composedPath();
    for (let i = 0; i < path.length; i++) {
      let elm = path[i];
      if (elm.dataset && elm.dataset["button"]) {
        let tag = elm.dataset["button"];
        if (this.defs[tag]?.disabled) return;
        if (e.type == "pointerdown") {
          elm.classList.add("ButtonGroup__button-selected");
          return;
        } else if (e.type == "pointerup") {
          elm.classList.remove("ButtonGroup__button-selected");
          let { radio, onOff, toggle, redo } = this.defs[tag];
          let property = [radio, toggle].find((key) => key);
          let prevTag = property ? this.props[property] : null;
          if (onOff != undefined) {
            this.props[tag] = this.props[tag] ? false : true;
            this.refresh();
          } else if (radio) {
            if (!redo && tag == prevTag) return; // ignore click on active radio button
            this.props[property] = tag;
            this.refresh();
          }
          if (this.handler) this.handler(e, property, tag, this.props, prevTag);
          return;
        }
      }
    }
  }

  fire(tag, e) {
    let { radio, toggle, redo } = this.defs[tag];
    let property = [radio, toggle].find((key) => key);
    let prevTag = property ? this.props[property] : null;
    if (radio) {
      if (!redo && tag == prevTag) return; // ignore click on active radio button
      this.props[property] = tag;
      this.refresh();
    }
    if (this.handler) this.handler(e, property, tag, this.props, prevTag);
  }
}

/**
class ColorPicker
    Podium's ColorPicker widget. It wraps the HTML native color picker
    together with a slider for adjusting alpa.
**/
class ColorPicker {
  static updateRecentColors() {
    // Every ColorPicker shows chips for the same list of recently used colors: rebuild them all.
    for (let ref of ColorPicker.pickers) {
      let picker = ref.deref();
      if (picker) picker.buildRecents();
      else ColorPicker.pickers.delete(ref);
    }
  }

  static pickers = new Set(); // WeakRefs to every ColorPicker, to update their recent colors
  static recentCount = 5; // recent-color chips shown in a picker

  // Push the given 7-digit hex color code onto the recentColors list in the ink ring's
  // stash, then update every picker's recent-color chips.
  // color: a 7-digit hex color code
  static pushRecentColor(color) {
    let recentColors = _menu_.rings.ink.stash.recentColors;
    let index = recentColors.indexOf(color);
    if (index > -1) recentColors.splice(index, 1);
    recentColors.unshift(color);
    while (recentColors.length > 10) recentColors.pop();
    ColorPicker.updateRecentColors();
  }

  static css = css(
    "ColorPicker",
    `.ColorPicker {
       position: relative;
       text-align: center;
       font-size: var(--font-size-base);
       display: flex;
       align-items: center;
       gap: var(--spacing-sm);
       box-sizing: border-box;
      }
      /* A row of round chips: the current color (tap: the color picker), the most
         recently used other colors (tap: use it), and the opacity button. Each has a
         hairline ring, so even a color close to the panel's shows. */
      .ColorPicker__colorWrapper {
        position: relative;
        flex: none;
        width: 2.2em;
        height: 2.2em;
        border-radius: 50%;
        box-shadow: inset 0 0 0 1px #0003, var(--button-shadow);
        background-image:
          linear-gradient(45deg, #ccc 25%, transparent 25%),
          linear-gradient(-45deg, #ccc 25%, transparent 25%),
          linear-gradient(45deg, transparent 75%, #ccc 75%),
          linear-gradient(-45deg, transparent 75%, #ccc 75%);
        background-size: 0.5em 0.5em;
        background-position: 0 0, 0 0.25em, 0.25em -0.25em, -0.25em 0;
        box-sizing: border-box;
        cursor: pointer;
        overflow: hidden;
      }
      .ColorPicker__color {
        position: absolute;
        opacity: 0;
        width: 100%;
        height: 100%;
        left: 0;
     }
     .ColorPicker__colorDisplay {
        position: absolute;
        inset: 0;
        border-radius: inherit;
        box-shadow: inset 0 0 0 1px #0003;
        pointer-events: none;
     }
     .ColorPicker__recents {
        flex: 1;
        min-width: 0;
        display: flex;
        justify-content: center;
        gap: .4em;
        overflow: hidden;
     }
     .ColorPicker__recent {
        flex: none;
        width: 1.5em;
        height: 1.5em;
        border-radius: 50%;
        box-shadow: inset 0 0 0 1px #0003, var(--button-shadow);
        cursor: pointer;
     }
     .ColorPicker__alpha {
        width: 2em;
        height: 2em;
        flex-shrink: 0;
        cursor: pointer;
        border-radius: 50%;
        box-shadow: 0 0 0 1px #0003, var(--button-shadow);
        box-sizing: border-box;
     }
     .ColorPicker__alphaSlider {
      z-index: var(--z-modal);
      background: #999; 
      border-radius: var(--border-radius);
      padding: var(--spacing-md);
      position: absolute;
      width:60%;
     }
      `
  );

  elm = helm(`
   <div class="Panel__item">
   <div data-tag="title" class="Panel__heading"></div>
   <div class="ColorPicker">
      <div class="ColorPicker__colorWrapper">
        <input data-tag="color" class="ColorPicker__color" type="color" colorpick-eyedropper-active="true"></input>
        <div data-tag="colorDisplay" class="ColorPicker__colorDisplay"></div>
      </div>
      <div data-tag="recents" class="ColorPicker__recents"></div>
      <svg data-tag="alpha" class="ColorPicker__alpha" viewBox="0 0 24 24">
          <defs>
            <pattern id="checkerboard" x="0" y="0" width="4" height="4" patternUnits="userSpaceOnUse">
              <rect x="0" y="0" width="2" height="2" fill="#ccc"/>
              <rect x="2" y="2" width="2" height="2" fill="#ccc"/>
              <rect x="2" y="0" width="2" height="2" fill="#fff"/>
              <rect x="0" y="2" width="2" height="2" fill="#fff"/>
            </pattern>
          </defs>
          <circle fill="url(#checkerboard)" cx="12" cy="12" r="11"/>
          <circle data-tag="alphaCircle" style="fill:#888;opacity:1;" cx="12" cy="12" r="9"/>
        </svg>
        <div data-tag="alphaSlider"></div>
     </div>
   </div>`);

  constructor(title, rgb = "#000", alpha = 1, handler = null) {
    Object.assign(this, dataIndex("tag", this.elm));
    ColorPicker.updateRecentColors();
    this.title.innerHTML = title;
    let stash = this.stash = { rgb, alpha };
    this.color.value = rgb;
    this.colorDisplay.style.backgroundColor = rgb;
    this.alphaCircle.style.fill = rgb;
    this.alphaCircle.style.opacity = alpha;

    let alphaSlider = new SliderGroup(
      stash,
      {
        alpha: {
          min: 0,
          max: 1,
          step: 0.01,
          value: alpha, // numeric alpha (was mistakenly `${rgb}` — the hex colour — which made the slider value NaN)
          msg: (tag, value) => `Opacity: ${Math.round(value * 100)}%`,
        },
      },
      () => {
        this.alphaCircle.style.opacity = stash.alpha;
        if (handler) handler(stash.rgb, stash.alpha);
      }
    );

    this.alphaGroup = alphaSlider;
    alphaSlider.elm.classList.add("ColorPicker__alphaSlider", "void");
    this.alphaSlider.replaceWith(alphaSlider.elm);

    listen(this.color, ["input", "change"], (e) => {
      this.alphaCircle.style.fill = stash.rgb = this.color.value;
      this.colorDisplay.style.backgroundColor = this.color.value;
      if (handler) handler(stash.rgb, stash.alpha);
      if (e.type == "change") ColorPicker.pushRecentColor(stash.rgb);
    });

    // tap a recent color's chip to use it
    listen(this.recents, "pointerup", (e) => {
      let rgb = e.target.closest(".ColorPicker__recent")?.dataset.color;
      if (!rgb) return;
      stash.rgb = this.color.value = rgb;
      this.colorDisplay.style.backgroundColor = this.alphaCircle.style.fill = rgb;
      if (handler) handler(stash.rgb, stash.alpha);
      ColorPicker.pushRecentColor(rgb);
    });
    ColorPicker.pickers.add(new WeakRef(this));
    this.buildRecents();

    listen(this.alpha, "pointerup", () => {
      if (!alphaSlider.elm.classList.toggle("void"))
        delay(1, () =>
          listen(
            _body_,
            "pointerup",
            () => alphaSlider.elm.classList.add("void"),
            { once: true }
          )
        );
      alphaSlider.refresh();
    });
  }

  set(rgb, alpha) {
    // Set the picker's color and opacity from outside. The handler is not called.
    Object.assign(this.stash, { rgb, alpha });
    this.color.value = rgb;
    this.colorDisplay.style.backgroundColor = rgb;
    this.alphaCircle.style.fill = rgb;
    this.alphaCircle.style.opacity = alpha;
    this.alphaGroup.refresh();
    this.buildRecents();
  }

  buildRecents() {
    // Show chips for the most recently used colors, other than the current one.
    let current = String(this.stash.rgb).toLowerCase();
    let colors = (_menu_.rings.ink.stash.recentColors || [])
      // Only plain hex colors: the list is stashed data, and goes into html below.
      .filter((c) => /^#[0-9a-f]{6}$/i.test(c) && c.toLowerCase() != current)
      .slice(0, ColorPicker.recentCount);
    clearChildren(this.recents);
    for (let c of colors)
      this.recents.append(helm(
        `<div class="ColorPicker__recent" data-color="${c}" style="background-color:${c}"></div>`));
  }
}


/**
class Curtain
  The Curtain is a div that overlays the entire window. It is used
  to dim the screen during performance situations where, for example,
  a tablet screen might be too bright for the a darkened stage. It can
  dim to black or to red. Red allows easier reading the score s.t. eyes stay
  "dark-adapged" for the rest of the room, as eyse are less sensitive to
  long-wavelength red light.

  If level is in 0-100, dim color is black, opacity = level / 100.
  otherwise level should be in 101 - 201: dim color is #A00000 (deep red), opacity = (201 - level) / 100

**/

class Curtain {

  on = false ;
  level = 60 ;

  curtain = helm(`<div data-tag="Curtain" style=
     "position:fixed;inset:0;pointer-events:none;opacity:0;transition: opacity ${animMs(1500)}ms ease;z-index:var(--z-curtain)">
      </div>`) ; // singleton div

  constructor() {
    _body_.append(this.curtain);
    delay(1, () => {
      try {
        let json = localStorage.getItem("menu");
        if (json) {
          let parsed = JSON.parse(json);
          let stash = parsed?.app?.cells?.curtain?.stash;
          if (stash && stash.on) {
            this.on = true;
            let { color, alpha } = stash;
            let curtain = this.curtain;
            curtain.style.transition = "none";
            if (color == 'Black') {
              curtain.style.background = "#000" ;
              curtain.style.opacity = alpha / 100 * .7 ;
              curtain.style.mixBlendMode = "normal";
            }
            else { // color == 'Red'
              curtain.style.background = "#A00000";
              curtain.style.opacity = alpha / 100;
              curtain.style.mixBlendMode = "multiply";
            }
            curtain.style.visibility = "visible" ;
            curtain.offsetHeight;
            curtain.style.transition = `opacity ${animMs(1500)}ms ease`;
          }
        }
      } catch (err) {}
    });
  }

  toggle() {
    this.on = !this.on ;
    let cell = window._menu_.rings.app.cells.curtain;
    cell.stash.on = this.on;
    let cellIcon = dataIndex("tag", cell.elm).cellIcon;
    cellIcon.innerHTML = iconPaths[this.on ? "Curtain On" : "Curtain"];
    this.update() ;
    window._menu_.stash();
  }

  update (immediate = false) {
    let curtain = this.curtain ;
    let {color, alpha} = window._menu_.rings.app.cells.curtain.stash;
    if (immediate) {
      curtain.style.transition = "none" ;
    }
    if(this.on) {
      if(color == 'Black') {
        curtain.style.background = "#000" ;
        curtain.style.opacity = alpha / 100 * .7 ;
        curtain.style.mixBlendMode = "normal";
      }
      else { // color == 'Red'
        curtain.style.background = "#A00000";
        curtain.style.opacity = alpha / 100;
        curtain.style.mixBlendMode = "multiply";
      }
      curtain.style.visibility = "visible" ;
    }
    else curtain.style.opacity = 0 ;
    if (immediate) {
      curtain.offsetHeight ; // force reflow
      curtain.style.transition = `opacity ${animMs(1500)}ms ease` ;
    }
  }

} 

window._curtain_ = new Curtain() ; // create the singleton

/**
  class ItemDrag
**/

// Drags one item of a list or grid by the pointer, to move it elsewhere in the list or take it out
// of it: the Table layout's pages (TableLayout's Organizer), the Layers panel's rows. This class does
// what every such drag shares: it lifts the item out of its list (on top, see-through, and moved to
// the body so nothing clips it, keeping its size), keeps it under the pointer, says what's under the
// pointer, and on release puts back the item's look. A subclass decides the rest: where the item
// would land, how its list shows that, and what letting go does.
//   new ItemDrag(@e, @item, @list): @e the event that started the drag, @item the element dragged,
//   @list the element its fellow items are in (a drop outside it takes the item out).
class ItemDrag {
  // The styles that lift an item: kept off the pointer's path, so elementFromPoint finds what's under
  // it, and drawn see-through. (And on top of everything: see the constructor.)
  static lift = { pointerEvents: "none", opacity: ".75", zIndex: "" };

  constructor(e, item, list) {
    this.item = item;
    this.list = list;
    let box = getBox(item), style = item.style;
    // The item's own inline values of every style the lift changes, to put back on release (see lower)
    this.saved = Object.fromEntries([...Object.keys(ItemDrag.lift), "fontSize"].map((k) => [k, style[k]]));
    // Its size is set in em: fixed at its present font size, so it's the same size once in the body
    let fontSize = getComputedStyle(item).fontSize;
    // On top of everything, panels included: they're stacked by the same counter (see _zTop_)
    Object.assign(style, ItemDrag.lift, { position: "absolute", fontSize, zIndex: ++_zTop_ });
    // Held where the pointer grabbed it (a subclass may hold it otherwise: see TableLayout's Organizer)
    this.offset = { x: e.clientX - box.x, y: e.clientY - box.y };
    _body_.append(item);
    this.follow(e);
  }

  follow(e) {
    // Keep the item under the pointer of pointer event @e
    this.item.style.left = e.clientX - this.offset.x + "px";
    this.item.style.top = e.clientY - this.offset.y + "px";
  }

  under(e) {
    // What's under the pointer of event @e: { target, inside }, the topmost element there (the lifted
    // item isn't one: see lift), and whether it's in the list. Over nothing, target is null.
    let target = document.elementFromPoint(e.clientX, e.clientY);
    return { target, inside: !!target && this.list.contains(target) };
  }

  lower() {
    // Put back the item's look, as it was before the drag: called first on release, before the item is
    // moved, copied or removed, so none of those ever sees it lifted. Its position is left as the drag
    // left it, for the subclass to settle (the item may fly away from where it was dropped).
    Object.assign(this.item.style, this.saved);
  }
}

/**
  class Drag
**/


class Drag {
  jabMaxDuration     = 150;  // ms
  jabMaxDisplacement = 10;   // px
  jitterThreshold    = 8;    // px
  terminalWindow     = 100;  // ms
  minVelocity        = 0.3;  // px/ms
  mvBufMax           = 20;   // max pointermove events to retain

  constructor(edown, opts = {}) {
    Object.assign(this, opts);
    this.edown    = edown;
    this.mvBuf    = [edown];
    this.jab      = false;
    this.lift     = false;
    this.moved    = false;
    this.duration = 0;
  }

  mv(e) {
    this.mvBuf.push(e);
    if (this.mvBuf.length > this.mvBufMax) this.mvBuf.shift();
    if (!this.moved)
      this.moved = Math.hypot(e.clientX - this.edown.clientX, e.clientY - this.edown.clientY) > this.jitterThreshold;
  }

  up(e) {
    this.duration = e.timeStamp - this.edown.timeStamp;
    let displacement = Math.hypot(e.clientX - this.edown.clientX, e.clientY - this.edown.clientY);
    if (this.duration < this.jabMaxDuration && displacement < this.jabMaxDisplacement)
      { this.jab = true; return this; }
    if (displacement < this.jitterThreshold)
      { this.lift = true; return this; }
    let termBuf = this.mvBuf.filter(ev => e.timeStamp - ev.timeStamp <= this.terminalWindow);
    if (termBuf.length < 2) { this.lift = true; return this; }
    let first = termBuf[0], last = termBuf[termBuf.length - 1];
    if (Math.hypot(last.clientX - first.clientX, last.clientY - first.clientY) < this.jitterThreshold)
      { this.lift = true; return this; }
    let dt = last.timeStamp - first.timeStamp;
    if (dt == 0) { this.lift = true; return this; }
    this.vX = (last.clientX - first.clientX) / dt;
    this.vY = (last.clientY - first.clientY) / dt;
    this.vXY = Math.hypot(this.vX, this.vY);
    let d = Math.atan2(this.vY, this.vX);
    this.dXY = d < 0 ? d + 2 * Math.PI : d;
    if (this.vXY < this.minVelocity) {
      let scale = this.minVelocity / this.vXY;
      this.vX *= scale; this.vY *= scale;
      this.vXY = this.minVelocity;
    }
    return this;
  }

  flingScroll(elm) {
    // After up(): if this drag scrolled @elm and was let go while moving, keep @elm scrolling at
    // the release's speed, slowing to a stop (see fling). A new press on @elm stops it.
    if (!this.moved || !this.vY) return;
    let from = elm.scrollTop, { to, dt } = Drag.fling(from, 0, elm.scrollHeight - elm.clientHeight, -this.vY);
    if (!dt) return;
    let ms = animMs(dt), t0 = performance.now(), stopped = false;
    if (!ms) return void (elm.scrollTop = to);
    listen(elm, "pointerdown", () => stopped = true, { once: true });
    let step = (t) => {
      if (stopped) return;
      let f = Math.min(1, (t - t0) / ms);
      elm.scrollTop = from + (to - from) * (1 - (1 - f) ** 2); // Ease-out, as a steady deceleration slows it.
      if (f < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  power(exp = 1.5) {
    // experimental: currenly unused
    let apply = v => Math.sign(v) * Math.pow(Math.abs(v), exp);
    this.vX  = apply(this.vX);
    this.vY  = apply(this.vY);
    this.vXY = Math.hypot(this.vX, this.vY);
    return this;
  }

  boost(threshold = 0.5, exp = 1.5) {
    // apply a power curve to velocity calculation, but with a minimum threshold
    let apply = v => {
      let a = Math.abs(v);
      return a <= threshold ? v : Math.sign(v) * (threshold + Math.pow(a - threshold, exp));
    };
    this.vX  = apply(this.vX);
    this.vY  = apply(this.vY);
    this.vXY = Math.hypot(this.vX, this.vY);
    return this;
  }

  // Compute kinematic fling destination and duration using constant deceleration.
  // vel: drag velocity in px/msec. Usually drag.vX or drag.vY.
  // pos: current position in px; min/max: clamped bounds for the destination.
  // k: deceleration constant (px/ms²) — larger = shorter flings.
  // Returns { to: destination in px, dt: animation duration in ms }.
  static fling(pos, min, max, vel, k = 0.001) {
    let dT = clamp(Math.abs(vel) / k, 200, 3000);
    let d  = vel * dT / 2;
    let to = clamp(pos + d, min, max);
    let dt = Math.abs(to - pos) > 1 ? clamp(Math.abs(2 * (to - pos) / vel), 200, 3000) : 0;
    return { to, dt };
  }

   // Compute transition duration using an exponential curve.
  static scrollDur(distance) {
    return clamp( 80 * Math.pow(Math.abs(distance), 0.45), 60, 650) ;
  }


}

function dragScroll(elm, { skip = null, onTap = null } = {}) {
  // Make @elm, a list too long for its box, scroll up and down as the panels' lists do: by
  // a drag, finger or mouse, coasting to a stop if let go while moving (see Drag's
  // flingScroll), and by the mouse wheel. The browser's own scrolling plays no part: give
  // @elm the class DragScroll (see the common css), which hides its scrollbar and stops the
  // browser panning it, and an overflow-y that lets it scroll (auto, or hidden). Podium
  // stops the wheel's own scrolling everywhere (see onWheel in main.js), hence the wheel
  // listener here.
  // @skip(e), if given, says whether a press, the pointerdown @e, is to be left alone: one
  //   on a control inside @elm (a button, a slider) is the control's, not a drag.
  // @onTap(edown, eup), if given, is called for a press that didn't move: the pointer is
  //   captured by @elm (below), so its release lands on @elm, not on what's under it, and
  //   whatever a tap on an item of the list does must be done here.
  // @returns the listeners, to be passed to unlisten (a panel pushes them onto its
  //   listeners).
  // The pointer is captured right away, on the press: capturing it mid-drag ends the touch
  // on Android (see TabView). A press marked taken (e.taken) isn't a long press that would
  // summon the menu (see Gestures.watch in main.js), however slowly it's dragged.
  return [
    ...listen(elm, "wheel", (e) => { elm.scrollTop += e.deltaY; }),
    ...listen(elm, "pointerdown", (e) => {
      if (skip?.(e)) return;
      e.taken = true;
      e.preventDefault(); // No text selection, nor dragging a link or image away.
      elm.setPointerCapture(e.pointerId);
      let drag = new Drag(e), startTop = elm.scrollTop;
      let mv = listen(elm, "pointermove", (emv) => {
        drag.mv(emv);
        if (drag.moved) elm.scrollTop = startTop - (emv.clientY - e.clientY);
      });
      listen(elm, "pointerup", (eup) => {
        unlisten(mv);
        drag.up(eup).flingScroll(elm);
        if (!drag.moved) onTap?.(e, eup);
      }, { once: true });
    }),
  ];
}


/**
class PodumSlider
  A custom html element that replaces <input type="range"> for use in
  the SliderGroup class defined later in this file.  Most widgets in
  Podium "wrap" html elements to provide additional functionality, but
  the PodiumSlider and PodiumInput defines a new, "custom" html elements.
**/


class PodiumSlider extends HTMLElement {
  static get observedAttributes() {
    return ["min", "max", "value", "step", "curve"];
  }

  static css = css(
    "PodiumSlider",
    `.Slider {
       position: absolute;
       width: calc(100% - 2.5em);
       height: 2em;
       left: 1.25em;
     }
     /* A mixing desk's fader: a slot, filled up to the cap in the accent color, and a
        ridged cap with an index line that lights while the value changes. */
     .Slider__track {
       position: absolute;
       top: calc(50% - .125em);
       height: .25em;
       width: 100%;
       background: var(--slider-slot);
       box-shadow: var(--slider-slot-shadow);
       border-radius: .125em;
     }
     .Slider__fill {
       height: 100%;
       background: var(--accent);
       border-radius: inherit;
     }
     .Slider__knob {
       position: absolute;
       width: 2em;
       height: 2.8em;
       top: calc(50% - 1.4em);
       border-radius: .25em;
       background-color: var(--slider-knob-bg);
       background-image:
         repeating-linear-gradient(to right, #0000 0 .2em, #0002 .2em .25em),
         linear-gradient(to bottom, #fff6, #fff0 45%, #0001),
         var(--pan-texture);
       box-shadow: var(--slider-knob-shadow); /* drop-shadow is here, not a filter (iOS) */
     }
     .Slider__knob-selected {
       background: var(--slider-knob-selected-bg);
     }
     .Slider__knob__indicator {
        position: relative;
        pointer-events: none;
        border-radius: .1em;
        width: .2em;
        height: 70%;
        top: 15%;
        left: calc(50% - .1em);
        background: var(--slider-indicator);
     }
     .Slider__knob__indicator-active {
        position: relative;
        background-color: var(--slider-indicator-active);
     }
     `
  );

  elm = helm(`
    <div data-tag="slider" class="Slider">
       <div data-tag="track" class="Slider__track"><div data-tag="fill" class="Slider__fill"></div></div>
       <div data-tag="knob" class="Slider__knob">
          <div data-tag="indicator" class="Slider__knob__indicator"></div>
       </div>
     </div>`);

  adjusting = false;
  pos = 0; // in [0,1]
  curve = 1; // 1 = linear; >1 = more resolution at low end
  sliderBox;
  knobBox;

  constructor() {
    super();
    // turn attributes into instance vars:
    let setAttr = (key) =>
      (this[key] = this.hasAttribute(key)
        ? parseFloat(this.getAttribute(key))
        : this[key]);
    ["min", "max", "value", "step", "curve"].forEach((attr) => setAttr(attr));
    this.disabled = this.hasAttribute("disabled") ? true : this.disabled;

    Object.assign(this, dataIndex("tag", this.elm));
    this.append(this.elm);

    listen([this.knob, this.track], "pointerdown", (e) => {
      e.taken = true;
      e.stopImmediatePropagation();
      this.adjusting = true;
      _menu_.busy = true;
      this.knob.classList.add("Slider__knob-selected");
      this.indicator.classList.add("Slider__knob__indicator-active");
      this.updateGeometry();
      let { knobBox, sliderBox } = this;
      this.knob.setPointerCapture(e.pointerId);

      let prevX = e.clientX;
      // frac accumulates continuously so sub-step progress isn't lost when
      // setPos snaps to the nearest step each frame.
      let frac = this.pos;
      let set = (clientX, delta) => {
        let dx = clientX - prevX;
        prevX = clientX;
        let t = Math.max(0, delta / knobBox.height - 0.5);
        let unitsPerPx = this.curve * (this.max - this.min) * Math.pow(Math.max(frac, 0.001), this.curve - 1) / sliderBox.width / this.step;
        let sensitivity = 1 + t * unitsPerPx * _sliderPrecision_;
        frac = clamp(frac + (dx / sliderBox.width) / sensitivity, 0, 1);
        this.setPos(frac);
      };

      set(
        e.clientX,
        Math.abs(e.clientY - sliderBox.top - sliderBox.height / 2)
      );

      let mv = listen(this.knob, "pointermove", (emv) => {
        e.stopImmediatePropagation();

        // For sliders, respond immediately without jitter filtering
        set(
          emv.clientX,
          Math.abs(emv.clientY - sliderBox.top - sliderBox.height / 2)
        );
        let ein = new Event("input", { bubbles: true });
        ein.clientX = emv.clientX;
        ein.clientY = emv.clientY;
        this.dispatchEvent(ein);
      });

      let done = listen(
        this.knob, "pointerup",
        (eup) => {
          unlisten(done);
          e.stopImmediatePropagation();
          unlisten(mv);
          this.adjusting = false;
          _menu_.busy = false;
          _menu_.autoOff.run();
          this.knob.classList.remove("Slider__knob-selected");
          this.indicator.classList.remove("Slider__knob__indicator-active");
          // notify listeners that slider is finished
          this.dispatchEvent(new Event("change", { bubbles: true })); 
        }
      );
    });
  }

  connectedCallback() {
    if (this.isConnected) this.setAttribute("value", this.value);
  }

  updateGeometry() {
    this.sliderBox = getBox(this.slider);
    this.knobBox = getBox(this.knob);
  }

  attributeChangedCallback(which, was, is) {
    if (this.adjusting) return;
    if (which != "value") {
      this[which] = parseFloat(is);
    } else {
      let v = parseFloat(is);
      if (!Number.isFinite(v)) return; // ignore a non-numeric "value" attribute
      let t = clamp((v - this.min) / (this.max - this.min), 0, 1);
      let pos = this.curve == 1 ? t : Math.pow(t, 1 / this.curve);
      this.setPos(pos);
    }
  }

  setPos(pos) {
    // set the pos, which represents slider position in [0,1].
    // NaN-safety: never emit a non-finite value. A degenerate drag (zero-width
    // geometry → div-by-zero) or a bad `value` attribute can produce a NaN pos;
    // bail rather than corrupt this.pos/this.value, which would otherwise poison
    // whatever stash the slider is bound to (e.g. numbers.pn → pgUse crash).
    if (!Number.isFinite(pos)) return;
    this.pos = pos;
    let value = (this.max - this.min) * Math.pow(pos, this.curve) + this.min;
    let snapped = Math.round(value / this.step) * this.step;
    this.value = Number.isInteger(snapped) ? snapped : parseFloat(snapped.toPrecision(6)); // discrete-ize value in this.step
    // Position knob as % of track width minus half the knob's fixed 2em width.
    // Using calc() avoids pxToEm, which breaks during font-size transitions.
    this.knob.style.left = `calc(${(pos * 100).toFixed(4)}% - 1em)`;
    this.fill.style.width = (pos * 100).toFixed(4) + "%";
  }
}

customElements.define("pod-slider", PodiumSlider);

/**
class PodiumInput
   Class that defines a custom text widget dom element that selects
   all text and focuses when attached to the dom
 **/
class PodiumInput extends HTMLInputElement {
  // usage: <input is="pod-input" type="text" placeholder="spot input">
  static observedAttributes = ["value"];

  constructor(...args) {
    super(...args);
  }

  connectedCallback() {
    delay(10, () => this.focus());
    delay(10, () => this.select());
  }

  attributeChangedCallback(name, oldValue, newValue) {
    /*unused */ 
  }
}

customElements.define("pod-input", PodiumInput, { extends: "input" });

/**
class Schedule
  A replacment for setTimeout based on requestAnimationFrame
**/

function schedule(delta, func) {
  // convenience for running single instance of schedule
  return new Schedule().run(delta, func);
}

class Schedule {
  cancelled = false;
  callable = null;

  constructor(delta = null, callable = null) {
    // Defines a scheduler that will call the given @callable
    // after the schedule has run for @delta msecs.  The Schedule
    // does not start running automatically: you must call
    // this.run() to actually start it. @delta and @callable are both
    // optional: if not provided, then you'll have to provide it (them)
    // in the subsequent this.run(delta, callable) call.
    this.delta = delta;
    this.callable = callable;
  }

  run(delta = null, callable = null) {
    // Start the schedule running, or restart an already
    // running Schedule. @delta and @callable are optional:
    // if provided, either or both will replace the @delta
    // and @callable optionally provided by the constructor,
    // or by a previous call to run.
    cancelAnimationFrame(this.af);
    this.delta = delta || this.delta;
    this.callable = callable || this.callable;
    this.cancelled = false;
    this.runTime = performance.now() + this.delta;
    let loop = (() => {
      if (this.cancelled) return;
      if (this.paused || performance.now() < this.runTime)
        this.af = requestAnimationFrame(loop);
      else this.callable(this);
    }).bind(this);
    loop();
    return this;
  }

  cancel() {
    // Cancel the next run. After this, call run(...) again to restart, if desired.
    this.cancelled = true;
  }

  elapsed() {
    // Return number of msecs this Schedule has been running.
    return performance.now() - (this.runTime - this.delta);
  }

  pause() {
    this.paused = performance.now();
  }

  resume() {
    if (this.paused) this.runTime += performance.now() - this.paused;
    this.paused = 0;
  }
}

/**
class Shade
  darkens the screen and displays a modal message...
  used as a singleton by calling the global singleton _shade_.show(...)
 **/
class Shade {
  static css = css(
    "Shade",
    `.Shade {
      backdrop-filter: blur(.3em);
      opacity: 0;
      background: radial-gradient(circle at center, var(--color-surface) 0, var(--color-surface) 10em, transparent 20em);
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      position: absolute;
      z-index: var(--z-shade);
      }
      .Shade__body {
       font-family: Brava;
       font-size: ${60 / _smallScreen_}px;
       line-height: ${60 / _smallScreen_}px;
       animation: colors calc(3s * var(--anim)) linear infinite;
       text-align: center;
      }
      @keyframes colors {
      	0% { color: #88f; }
      	33% { color: #8f8; }
      	66% { color: #f88; }
      }
   `
  );

  elm = helm(`
    <div class="Shade">
      <div data-tag="body" class="Shade__body">
        \ue4c0<br>
        <div data-tag="msg"></div>
        <button data-tag="cancel">DISMISS</button>
      </div>
     </div>`);

  scheduler = new Schedule();
  msgStack = [];
  onCancel = null;

  constructor() {
    Object.assign(this, dataIndex("tag", this.elm));
    listen(this.cancel, "click", () => {
      this.hide();
      if(this.onCancel) {
        let onCancel = this.onCancel;
        this.onCancel = null;
        onCancel();
      }
    })
  }

  show(message = "Loading", fadeIn=1500) {
    this.message = message;
    this.msgStack.push(message);
    this.msg.innerHTML = message;
    _body_.append(this.elm);
    this.elm.style.opacity = 0;
    reflow();
    this.elm.style.transition = `opacity ${animMs(fadeIn)}ms ease-in`;
    this.scheduler.run(fadeIn, () => (this.elm.style.opacity = 1));
  }

  update(message) {
    this.msg.innerHTML = message;
  }

  hide() {
   this.msgStack = [];
    this.elm.style.transition = `opacity ${animMs(5500)}ms ease-in`;
    this.elm.style.opacity = 0;
    this.scheduler.run(500, () => this.elm.remove());
  }

  pop() {
    if (this.msgStack.length == 0) return;
    this.msgStack.pop();
    this.msgStack.length == 0
      ? this.hide()
      : this.show(this.msgStack[this.msgStack.length - 1]);
  }
}

window._shade_ = new Shade();

async function sleep(ms) {
  // sleep for (at least) ms
  let until = performance.now() + ms;
  return new Promise((resolve) => {
    let run = () => performance.now() >= until ? resolve() : requestAnimationFrame(run);
    requestAnimationFrame(run);
  })
}


/**
class SliderGroup
   Displaying one of more slider widgets
**/

class SliderGroup {
  static css = css(
    "SliderGroup",
    `.SliderGroup {
       font-size: var(--font-size-sm);
       color: var(--color-text);
       text-align: center;
      }
    /* A "Label: value" message shows its label muted and its value in the text color
       (see setMsg). */
    .SliderGroup__msg { display: block; }
    .SliderGroup__label { color: var(--label-color); }
    .SliderGroup__value { font-variant-numeric: tabular-nums; font-weight: var(--value-weight); }
    .SliderGroup__SliderBlock {
       margin-bottom: var(--spacing-md);
     }
     .SliderGroup__SliderBlock__Slider {
        display: block;
        position: relative;
        width: 100%;
        height: 2em;
        margin-top: var(--spacing-sm);
     }
     .SliderGroup__SliderBlock__Slider-disabled {
       opacity: 0.35;
       pointer-events: none;
     }
    .SliderGroup--grid {
       display: grid;
       grid-template-columns: 1fr 1fr;
       column-gap: var(--spacing-md);
     }
   `
  );

  elm = helm(`<div data-tag="sliderGroup" class="Panel__item SliderGroup">`);

  dataIndex = null;
  handler = null;

  constructor(props, defs, handler) {
    // defs is an object thus: { tag:{min:,max:,msg:, <<disabled:trueOrFalse>>,},tag:{...}, ...}
    // props is an object that we can read/write (usually a menu cell's stash var or a Score's stash var,
    // but any object will do), to read/write the slider value from/to.
    // handler is a (possibly empty) callback invoked when slider value changes,
    //    throttle: <<msecs>>, throttle calling of any handler
    // Grid mode is activated automatically when any def has col, row, or fullWidth set.
    this.props = props;
    // Any keys not assigned in def are given default values:
    this.defs = defs;
    this.handler = handler;
    for (let tag in defs) {
      let tagDef = Object.assign(
        {
          min: 1,
          max: 1,
          step: 1,
          value: 1,
          curve: 1,
          disabled: false,
          throttle: -1,
        },
        defs[tag]
      );
      defs[tag] = tagDef;
      let elm = helm(
        `<div class="SliderGroup__SliderBlock" data-tag="${tag}"><span data-tag="${tag}_msg" class="SliderGroup__msg">${this.formatMsg(
          tag
        )}</span>
             <pod-slider class="SliderGroup__SliderBlock__Slider" data-tag="${tag}_slider"
               min="${tagDef.min}" max="${tagDef.max}" step="${tagDef.step}" value="${tagDef.value}" curve="${tagDef.curve}">
          </pod-slider></div>`
      );
      if (tagDef.fullWidth) elm.style.gridColumn = "1 / -1";
      else if (tagDef.col != null) elm.style.gridColumn = tagDef.col;
      if (tagDef.row != null) elm.style.gridRow = tagDef.row;
      this.elm.append(elm);
    }
    let useGrid = Object.values(defs).some(d => d.col != null || d.row != null || d.fullWidth);
    if (useGrid) this.elm.classList.add("SliderGroup--grid");
    this.dataIndex = dataIndex("tag", this.elm);
    listen(this.elm, ["input", "change"], this.handle.bind(this));

    this.refresh();
  }

  formatMsg(tag) {
    // Formats and returns string value of this.defs[tag].msg:
    // it  can be a callback that returns a string, or it can be a string
    // that will be formatted using {min},{max},{value},{step}
    // substitutions. If value is non-null, it's used instead of
    // the value in the tag def: see this.progress. If the msg
    // contains "...", the panel shows it only up to the "..." (see refresh), and the floating
    // msg shows all of it, without the "..." (see handle).
    let tagDef = this.defs[tag];
    let value = this.props[tag];
    if (tagDef.msg instanceof Function) return tagDef.msg(tag, value) ;
    else if (typeof tagDef.msg == "string")
      return tagDef.msg.format({
        min: tagDef.min,
        max: tagDef.max,
        value: value,
      });
    else return "";
  }

  handle(e) {
    // Function called whenever a slider in the group generates an
    // input or change event.  It will update the slider's text, and call
    // the user-supplied handler callback, passing the event, the
    // slider's tag, and the slider's value. The slider's value
    // is written into this.props as the value of the slider's tag.
    let tag = e.target.parentElement.dataset.tag;
    let sliderElm = this.dataIndex[tag + "_slider"];
    this.props[tag] = Number(sliderElm.value);
    this.refresh();
    if (this.defs[tag].throttle > 0) {
      let def = this.defs[tag];
      if (def.throttler) def.throttler.run();
      else
        def.throttler = new Schedule(def.throttle, () =>
          this.handler(e, tag, sliderElm.value, this)
        ).run();
    } else if (this.handler) this.handler(e, tag, sliderElm.value, this);
    // Create a ptrMsg...but only once per pointerDown...pointerUp. We use this.ptrMsg to know if we've already
    // created one, and set it to null when we get the "sliderDone" msg sent when the slider gets a pointerup.
    // A msg with "..." in it is shown in the panel only up to the "..." (see refresh); this
    // floating msg shows all of it, with the "..." taken out.
    if (!this.ptrMsg) this.ptrMsg = ptrMsg(e, () => this.formatMsg(tag).replace("...", ""));
    if (e.type == "change") this.ptrMsg = null;
  }

  refresh() {
    // call this whenever this.props is modified, or
    // this.defs is changed, to update all sliders
    // step, min, max, values, and text.  Note that the
    // slider's value is held in this.props, not
    // in this.defs.
    for (let tag in this.defs) {
      let tagDef = this.defs[tag];
      let elm = this.dataIndex[tag];
      let sliderElm = this.dataIndex[tag + "_slider"];
      sliderElm.min = tagDef.min;
      sliderElm.max = tagDef.max;
      sliderElm.step = tagDef.step;
      // Delay setAttribute because refresh is sometimes called before
      // slider(s) attached to dom, but PodiumSliders need to be attached
      // to work properly:
      delay(5, () => sliderElm.setAttribute("value", this.props[tag]));
      if (tagDef.disabled)
        elm.classList.add("SliderGroup__SliderBlock__Slider-disabled");
      else elm.classList.remove("SliderGroup__SliderBlock__Slider-disabled");
      this.setMsg(tag, this.formatMsg(tag).replace(/(.*?\.\.\.).*/, "$1"));
    }
  }

  progress(tag, value, min = null, max = null) {
    // Treat a slider in a sliderGroup as if it was a progress bar:
    // update the single slider defined by tag, value, min, max,
    // and skip the usual call this.handler. min and max are optional
    let sliderElm = this.dataIndex[tag + "_slider"];
    if (min != null) this.defs[tag].min = sliderElm.min = min; // 0 is a min, too.
    if (max != null) this.defs[tag].max = sliderElm.max = max;
    sliderElm.setAttribute("value", value);
    this.props[tag] = value;
    this.setMsg(tag, this.formatMsg(tag));
  }

  setMsg(tag, html) {
    // Messages are html (e.g. with page numbers exempted from auto-translation), and are
    // (re)written as a whole into their own element: the browser's auto-translation
    // replaces text nodes with its own elements, so a text node can't be updated in place.
    // A "Label: value" message is split into a label and a value, to style each (see the css).
    let msgElm = this.dataIndex[tag + "_msg"];
    if (msgElm.msg == html) return;
    msgElm.msg = html;
    let i = html.indexOf(": ");
    let split = i > 0 && !html.slice(0, i).includes("<");
    msgElm.innerHTML = split
      ? `<span class="SliderGroup__label">${html.slice(0, i)}:</span> <span class="SliderGroup__value">${html.slice(i + 2)}</span>`
      : html;
  }
}

/**
class Surface
  Base class for widgets that are normally attached to a panel but
  can be detached and moved/zoomed independently.
**/

class Surface {
  static css = css(
    "Surface",
    `
    .Surface {
      font-size:1em;
      position:absolute; 
      width:8em;
      height:8em;
      z-index:100;
    }
    /* Some Surface subclasses need an outline */
    .Surface__outline 
    { border: 1px solid #444;
      border-radius:var(--border-radius);
      padding:1em;
      touch-action:none;
      box-sizing:border-box;
      background: #4444;
    }
    [data-theme="Dark"] .Keyboard__outline
    { border: 1px solid #aaa;
    }
  `);

  surface = helm(`<div data-tag="surface" class="Surface"></div>`);
  // When defined, cicular part of the surface that reacts to drag gestures
  // ...used by Clock and StopWatch to disallow dragging ouside of circle
  surfaceDragElm = null; 

  constructor(panel, ScreenPanel) {
    this.panel = panel;
    let surface = this.surface;
    // Give surface same tag as its panel:
    this.surface.dataset.tag = this.panel.elm.dataset.tag;
    let longPresser = new Schedule();

    panel.listeners.push(listen(surface, "pointerdown", (e) => {
      // A detached surface has no header, so a double tap on the surface itself, not on one of its
      // controls, does what a double tap on the header does. The exception is a cell whose tap only
      // opens its panel: see Menu's cell.panelOnly.
      if (!e.taken && surface.parentElement == _body_ && !panel.cell.panelOnly) panel.cellTaps(_body_);
      e.taken = true;
      // set z-index to bring surface on top (note: Curtain class manages its own z-index)
      if(this.constructor.name != "Curtain" && surface.parentElement == _body_) surface.style.zIndex = ++_zTop_;

      let box = getBox(surface) ;
      let maxLeft = window.innerWidth - box.width;
      let maxTop = window.innerHeight - box.height;
      // When this.surfaceDragElm defined, we Ignore pointerdown outside of circular area enclosed by it.
      // This is used to diable dragging outside of Clock/Stopwatch's circular faces
      if(this.surfaceDragElm) {
        box = getBox(this.surfaceDragElm) ;
        if (Math.hypot(e.clientX - box.x - box.width / 2, e.clientY - box.y - box.height / 2) > box.width / 2) return;
      }
      _body_.setPointerCapture(e.pointerId);
      longPresser.run(_gs_, () => this.onSurfaceEvent("press")) ;
      // Where the surface was grabbed, measured from its own top left, once, here at the press,
      // and kept for the whole drag. Not from e.offsetX/Y: those are relative to whatever was
      // touched, such as the Edit pad's middle icon, and using them made the surface jump.
      let grab = getBox(surface), dX = e.clientX - grab.x, dY = e.clientY - grab.y;
      let fling = new Drag(e);
      let mv = listen(_body_, "pointermove", (emv) => {
        // subclasses can set e.frozeon=true to disable move processing
        // for this event (see, for example, class Keyboard in panel.js)
        if(e.frozen) return ; 
        fling.mv(emv) ;
        if (surface.parentElement == _body_ && !e.noMove) {
          surface.style.left = clamp(emv.clientX - dX, 0, maxLeft) + "px";
          surface.style.top = clamp(emv.clientY - dY, 0, maxTop) + "px";
        }
        else if (fling.moved) {
          // attach surface to document body
          longPresser.cancel();
          surface.style.fontSize = panel.elm.style.fontSize;
          surface.style.position = "absolute";
          surface.classList.add("pz"); // this makes it pan-zoomable
          surface.style.zIndex = panel.elm.style.zIndex;
          _body_.append(surface);
          _pzTarget_ = surface; // this allows pan-zooming without having to reselect
          ScreenPanel.pzTarget = surface ; 
//          hide(this.panel.elm, dataIndex("tag", this.panel.cell.elm).cellIcon);
          hide(this.panel.elm, dataIndex("tag", this.panel.cell.elm).cellIcon);
          surface.style.left = emv.clientX - dX + "px";
          surface.style.top = emv.clientY - dY + "px";
        }
      });

      listen(_body_, "pointerup", (eup) => {
        fling.up(eup) ;
        longPresser.cancel();
        unlisten(mv);
        if (fling.dXY) { // fling detected
          this.hide();
          if (this.panel.constructor != ScreenPanel) ScreenPanel.update(null);
        }
        else if (eup.timeStamp - e.timeStamp < _gs_) this.onSurfaceEvent("click");
      }, { once: true });
    }));
    delay(2, () => this.build());
  }

  hide() {
    // Animate the detached surface flying back to its menu cell, then hide it.
    // Like the global hide(), this is a `transform` (translate + scale) animation,
    // which iOS Safari honors: it refuses to interpolate left/top + font-size on
    // the surface (an absolutely-positioned, composited element), snapping it to
    // the destination. The surface is self-positioned with no position:fixed
    // descendants, so it needs none of hide()'s care over the "glue" bug.
    let surface = this.surface;
    if (surface.parentElement != _body_ || surface.hiding) return;
    surface.hiding = true;
    let ms = animMs(500);
    numb(surface, 500);
    let onElmBox = getBox(dataIndex("tag", this.panel.cell.elm).cellIcon);
    let elmBox = getBox(surface);
    // translate the surface's CENTER onto the cell icon's CENTER, shrinking to nothing
    let dx = (onElmBox.x + onElmBox.width / 2) - (elmBox.x + elmBox.width / 2);
    let dy = (onElmBox.y + onElmBox.height / 2) - (elmBox.y + elmBox.height / 2);
    let saved = {
      transform: surface.style.transform,
      transition: surface.style.transition,
      transformOrigin: surface.style.transformOrigin,
    };
    surface.style.transformOrigin = "center center";
    surface.style.transform = "translate(0px, 0px) scale(1)"; // FROM
    surface.style.transition = `transform ${ms}ms`; // default `ease`; stay opaque, scale(0) vanishes it
    reflow();
    surface.style.transform = `translate(${dx}px, ${dy}px) scale(0)`; // TO
    schedule(ms, () => {
      surface.style.visibility = "hidden";
      surface.style.transition = saved.transition;
      surface.style.transform = saved.transform; // reset so a later show() is clean
      surface.style.transformOrigin = saved.transformOrigin;
      surface.hiding = false;
    });
  }

  destructor() {
    this.surface.remove();
  }

  build() {}

  onSurfaceEvent(e, eup, type) {}

  show() {
    let surface = this.surface;
    surface.style.position = "static";
    surface.style.fontSize = "1em";
    surface.classList.remove("pz");
    surface.style.visibility = "unset"; // *not* visible: want to inherit
    this.panel.body.prepend(surface);
  }
}

/**
class TabView
  Class implementing a gui Tabbed Panel view for
  use by Panel subclasses
**/

class TabView {
  static css = css(
    "TabView",
    `.Tab__tag {
       display: inline-block;
       height: 2.2em;
       line-height: 2.2em;
       width: 8em;
       text-align: center;
       margin: 0.4em;
       font-weight: 500;
    }
    .Tab__tag-selected {
      border-radius: var(--border-radius);
      background-color: var(--panel-bg);
    }
    .TabView__frame {
       margin-top: var(--spacing-sm);
       width: 100%;
       height: 3em;
    }
    .TabView__sash {
       position: relative;
       display: flex;
       width: max-content;
       min-width: 100%;
       height: 3em;
       touch-action: none;
       background: var(--panel-header-bg);
       background-image: var(--pan-texture);
       -webkit-mask-image: linear-gradient(to right, transparent, black .8em, black calc(100% - .8em), transparent);
       mask-image: linear-gradient(to right, transparent, black .8em, black calc(100% - .8em), transparent);
    }
    .TabView__sash-edge {
      top: 3.5em;
      height: 8em;
    }
    .TabView__faces {
       height: calc(100% - 3em);
       width: 100%;
       top: 3em;
   }
   .TabView__face {
       position: absolute;
       width: 100%;
       height: 100%;
   }
  `
  );

  static Tab = class Tab {
    tag = helm(`<div class='Tab__tag'></div>`);
    face = helm(`<div data-tag="face" class="TabView__face void"></div>`);
    onSelect = null;
    onDeselect = null;

    constructor(title) {
      // Title is a string to diplay on the tag. If iconPaths[title] exists,
      // the tag will display that icon to the left of title, and the title
      // will not be translated.
      this.tag.textContent = title;
      if (iconPaths[title]) {
        this.tag.translate = false;
        this.tag.prepend(
          helm(
            `${iconSvg(title, {
              style:
                "pointer-events:none;height:1.5em;top:.5em;position:relative;padding-right:.3em;",
            })}`
          )
        );
      }
      this.face.dataset.tag = title + "_face";
    }

    select() {
      this.tag.classList.add("Tab__tag-selected");
      this.face.classList.remove("void");
      if (this.onSelect) this.onSelect(this);
    }

    deselect() {
      this.tag.classList.remove("Tab__tag-selected");
      this.face.classList.add("void");
      if (this.onDeselect) this.onDeselect(this);
    }
  };

  elm = helm(`
      <div data-tag="frame" class="TabView__frame">
        <div data-tag="sash" class="TabView__sash"></div>
        <div data-tag="faces" class="TabView__faces"></div>
    </div>`);

  tabs = {};
  selectedTab = null;
  // Horizontal dragging of sash can be disabled by settings draggable
  // to false directly after the constructor.
  draggable = true;

  // Pass a reference to the panel this tabView is attached to
  constructor(panel, ...tabNames) {
    this.panel = panel;
    Object.assign(this, dataIndex("tag", this.elm));
    for (let name of tabNames) this.addTab(name);

    // justDragged flags a pointerup that ends a real drag, so the tap-select listener
    // below can ignore it. downTarget remembers which element pointerdown actually hit,
    // because setPointerCapture (called unconditionally below, right at pointerdown)
    // retargets every subsequent event's e.target to the sash itself - including a plain
    // tap's pointerup - so e.target can no longer be used to identify which tab was
    // pressed. Neither of these depend on the platform-specific quirks that broke the
    // old e.target-retargeting-based disambiguation on real Android touch hardware.
    let justDragged = false;
    let downTarget = null;
    listen(this.sash, "pointerup", (e) => {
      let target = downTarget ?? e.target;
      downTarget = null;
      if (justDragged) { justDragged = false; return; }
      let tagElm = target.closest?.(".Tab__tag");
      if (tagElm) this.selectTab(tagElm);
    });

    if (this.draggable)
      delay(5, () =>
        this.panel.listeners.push(
          listen(this.sash, "pointerdown", (e) => {
            downTarget = e.target;
            let fling = new Drag(e);
            let offsetX = e.clientX - this.sash.offsetLeft;
            let limit = this.sash.offsetWidth - this.frame.offsetWidth;
            // Capture immediately, before any movement, rather than deferring until
            // fling.moved is true: calling setPointerCapture mid-gesture from inside an
            // active pointermove handler causes Android Chrome to terminate the touch
            // sequence (fires a synthetic pointerup) on real hardware. Capturing up front
            // is the standard safe pattern and no longer needed for tap/drag disambiguation
            // now that justDragged (below) handles that explicitly.
            this.sash.setPointerCapture(e.pointerId);
            let mv = listen(this.sash, "pointermove", (emv) => {
              fling.mv(emv) ;
              if (fling.moved) justDragged = true;
              this.sash.style.left =
                clamp(emv.clientX - offsetX, -limit, 0) + "px";
              e.emv = emv;
            });
            listen(this.sash,"pointerup",
              (eup) => {
                unlisten(mv);
              },
              { once: true }
            );
          })
        )
      );
  }

  addTab(name, after = null) {
    // Add a tab named @name, placed right after the tab named @after, or last if
    // @after is null or names no tab. The constructor adds its tabs this way; a panel
    // can also add one later, as the Copy panel adds its Scanner tab once it knows the
    // device has a camera. Returns the new tab.
    let tab = new TabView.Tab(name);
    let prev = this.tabs[after];
    if (prev) {
      prev.tag.after(tab.tag);
      prev.face.after(tab.face);
    } else {
      this.sash.append(tab.tag);
      this.faces.append(tab.face);
    }
    this.tabs[name] = tab;
    return tab;
  }

  selectTab(tagOrName) {
    let select = (tab) => {
      tab.select();
      this.selectedTab = tab;
    };

    for (let [name, tab] of Object.entries(this.tabs)) {
      tagOrName == tab.tag || tagOrName == tab.tag.textContent
        ? select(tab)
        : tab.deselect();
    }
  }
}

/**
Stand-alone functions, arranged alphabetically (mostly!)
**/

function animate(elm, from, to, transition, finalize) {
  // use css transition to animate from one state to another. One or both
  // of @from and @to are assumed to be defined.
  // @elm element to transition
  // @from starting css styles. If null, current styles are used
  // @to ending css styles. If null, current styles are used.
  // @transition transition def...set to "unset"  after transition has completed
  // @finalize (optional)...function to run after transition has completed
  //
  // A move and/or resize (@to holding only left, top, fontSize) is not transitioned
  // on those properties: each frame of that is a re-layout (and, for fontSize, a
  // re-raster of everything inside @elm). It "flies" instead: see fly().
  //
  // @transition's durations are those at normal speed: animMs() scales them.
  transition = transition.replace(/([\d.]+)(m?s)\b/g, (t, n, unit) => animMs(n * (unit == "s" ? 1000 : 1)) + "ms");
  if (!_animScale_) { // no animation: straight to the end state (and @finalize, as ever, afterwards)
    animateStop(elm);
    Object.assign(elm.style, from, to, { transition: "unset" });
    if (finalize) queueMicrotask(finalize);
    return;
  }
  if (Object.keys(to).every((k) => FLY_PROPS.includes(k)) && (!elm.style.transform || elm.flight)
      && fly(elm, from, to, transition, finalize)) return;
  animateStop(elm);
  if(from) 
    for (let [k, v] of Object.entries(from)) elm.style[k] = v;
  reflow();
  elm.style.transition = transition;
  for (let [k, v] of Object.entries(to)) elm.style[k] = v;
  // transitionend bubbles: ignore descendants' transitions, which would otherwise
  // end this one early (and run @finalize before @elm got where it was going).
  let listener = listen(elm, "transitionend", (e) => {
    if (e.target !== elm) return;
    unlisten(listener);
    elm.style.transition = "unset";
    if (finalize) finalize();
  });
}

let FLY_PROPS = ["left", "top", "fontSize"];

function animMs(ms) {
  // How long an animation designed to last @ms should last now.
  // It's 0 when animation is off: callers must then go straight to the end state.
  return ms * _animScale_;
}

function setAnimScale(scale) {
  // Scale every animation's duration by @scale: 1 normal, 0 none (e.g. for an e-ink screen).
  // The one place window._animScale_ changes: css's --anim, which scales its durations, stays in step.
  window._animScale_ = scale;
  document.documentElement.style.setProperty("--anim", scale);
}

function animateStop(elm) {
  // Finish a fly() now: @elm jumps to its end state.
  let flight = elm.flight;
  if (!flight) return;
  elm.flight = null;
  unlisten(flight.listener);
  Object.assign(elm.style, { transition: "unset", transform: "", transformOrigin: flight.origin }, flight.shrinkTo);
}

function clamp(num, min, max) {
  return Math.min(Math.max(num, min), max);
}

function clearChildren(elm) {
  while (elm.firstChild) elm.removeChild(elm.firstChild);
}

function dataIndex(key, elm) {
  // Finds all occurences of data-{key}:{value} in
  // elm and its children (recursively).  Returns a map
  // of all value:element. Assumes the key is only used once
  // in the elmTree.
  let index = {};
  (function buildIndex(key, elm) {
    // Note: recursive IIFE
    if (key in elm.dataset) index[elm.dataset[key]] = elm;
    Array.from(elm.children).forEach((childElm) => buildIndex(key, childElm));
  })(key, elm);
  return index;
}

function delay(frameCount, func) {
  // delay execution of a function a given number of animation frames
  if (frameCount <= 0) return func();
  requestAnimationFrame(() => delay(frameCount - 1, func));
}

function delayMs(msec, func) {
  // delay execution of @func until @msec real milliseconds have elapsed.
  // Deadline-based against the wall clock, so it needs no frame-rate
  // calibration and is immune to variable refresh rates: unlike delay(),
  // which counts a fixed number of animation frames, this counts time.
  if (!(msec > 0)) return func(); // 0/negative/NaN: run now (no rAF, no wedge)
  let runTime = performance.now() + msec;
  let loop = () => (performance.now() < runTime ? requestAnimationFrame(loop) : func());
  loop();
}

function dialog(
  innerHtml,
  buttonsDef = { Cancel: { svg: "Cancel" } },
  handler = (e, _x, _y, args) => args.close()
) {
  // Create a dialog displaying a message plus a ButtonGroup.
  // example:
  //  let dialog = dialog("close me", { Close: { svg:"Split"}}, (e,prop,tag,args) => {
  //    dialog.close();
  //  }
  // dialog.showModal();
  //
  // The most common usage is for a simple error message with a cancel button that
  // automatically dismisses the dialog...this is the default, if def and handler are
  // undefined in the call.
  let elm = helm(`<dialog class="dialog"><div>${innerHtml}</div></dialog>`);
  let buttonsElm = new ButtonGroup(
    {
      close: () => {
        elm.close();
        elm.remove();
      },
      elm: elm,
    },
    buttonsDef,
    handler
  ).elm;
  // Native Escape and programmatic close must release the dialog too.
  listen(elm, "close", () => elm.remove(), { once: true });
  listen(elm, "cancel", (e) => {
    if (Object.keys(buttonsDef).length == 0) {
      // A dialog with no buttons (a blocking message) can't be dismissed with Escape: the only way
      // out of it is to leave the tab.
      e.preventDefault();
    } else if (Object.hasOwn(buttonsDef, "Cancel")) {
      e.preventDefault();
      buttonsElm.self.fire("Cancel", e);
    }
  });
  buttonsElm.style.marginTop = "1em";
  elm.append(buttonsElm);
  _body_.append(elm);
  // put a reference to the buttons element onto
  // the dialog element:
  elm.buttonsElm = buttonsElm;
  elm.msg = elm.firstElementChild;
  elm.showModal();
  return elm;
}

let fontMap = {
  // map pdf font names to html canvas font structures.
  Courier: { fontFamily: "Courier", fontStyle: "normal", fontWeight: "normal" },
  "Courier-Bold": {
    fontFamily: "Courier",
    fontStyle: "normal",
    fontWeight: "bold",
  },
  "Courier-Oblique": {
    fontFamily: "Courier",
    fontStyle: "oblique",
    fontWeight: "normal",
  },
  "Courier-BoldOblique": {
    fontFamily: "Courier",
    fontStyle: "oblique",
    fontWeight: "bold",
  },
  Helvetica: {
    fontFamily: "Helvetica",
    fontStyle: "normal",
    fontWeight: "normal",
  },
  "Helvetica-Bold": {
    fontFamily: "Helvetica",
    fontStyle: "normal",
    fontWeight: "bold",
  },
  "Helvetica-Oblique": {
    fontFamily: "Helvetica",
    fontStyle: "oblique",
    fontWeight: "normal",
  },
  "Helvetica-BoldOblique": {
    fontFamily: "Helvetica",
    fontStyle: "oblique",
    fontWeight: "bold",
  },
  "Times-Roman": {
    fontFamily: "Times Roman",
    fontStyle: "normal",
    fontWeight: "normal",
  },
  "Times-Bold": {
    fontFamily: "Times Roman",
    fontStyle: "normal",
    fontWeight: "bold",
  },
  "Times-Italic": {
    fontFamily: "Times Roman",
    fontStyle: "italic",
    fontWeight: "normal",
  },
  "Times-BoldItalic": {
    fontFamily: "Times Roman",
    fontStyle: "italic",
    fontWeight: "bold",
  },
  "Music Symbols": { fontFamily: "Brava", fontStyle: "normal", fontWeight: "normal" }, // Brava, our Bravura Text: see build_font.py.
  "Patrick Hand": { fontFamily: "Patrick Hand", fontStyle: "normal", fontWeight: "normal" },
};

let fontUnmap = // reverse dict to look up pdf font name given string of form "fontFamily/fontStyle/fontWeight"
  Object.fromEntries(
    Object.entries(fontMap).map(([k, v]) => [
      `${v.fontFamily}/${v.fontStyle}/${v.fontWeight}`,
      k,
    ])
  );

function fly(elm, from, to, transition, finalize) {
  // animate()'s move/resize, done as ONE compositor-only `transform` transition:
  // @elm is laid out once, in its end state, and a translate + scale carries it
  // there from where (and at the size) it started. Scaling about @elm's origin
  // looks the same as transitioning its font-size, as its content is sized in em.
  // Returns false, having changed nothing, if there's nothing it can fly.
  let timing = flyTiming(transition);
  if (!timing) return false;
  let inFlight = elm.flight ? flyState(elm) : null; // re-targeted mid-flight: take off from where it appears
  animateStop(elm);
  let before = Object.fromEntries(FLY_PROPS.map((k) => [k, elm.style[k]]));
  let transition0 = elm.style.transition, origin = elm.style.transformOrigin;
  elm.style.transition = "none";
  if (from) Object.assign(elm.style, from);
  let a = !from && inFlight ? inFlight : flyState(elm);
  Object.assign(elm.style, to);
  let b = flyState(elm);
  // The layout held during the flight is the end state, unless that has no size
  // (a shrink to nothing): then it's the start state, and @to is applied on landing.
  let shrink = b.font == 0;
  if (shrink) Object.assign(elm.style, before, from ?? {});
  let lay = shrink ? flyState(elm) : b;
  if (lay.font == 0) { // no size at either end: nothing to scale from
    Object.assign(elm.style, before, { transition: transition0 });
    return false;
  }
  // a property the transition gave no duration jumps straight to its end value
  let start = { x: timing.move ? a.x : b.x, y: timing.move ? a.y : b.y, font: timing.scale ? a.font : b.font };
  let xform = (s) => `translate(${s.x - lay.x}px, ${s.y - lay.y}px) scale(${s.font / lay.font})`;
  elm.style.transformOrigin = "0 0";
  elm.style.transform = xform(start);
  reflow();
  elm.style.transition = `transform ${Math.max(timing.move, timing.scale)}ms ${timing.ease}`;
  elm.style.transform = xform(b);
  let listener = listen(elm, "transitionend", (e) => {
    if (e.target !== elm || e.propertyName != "transform") return; // Bubbled up from a descendant.
    animateStop(elm);
    if (finalize) finalize();
  });
  elm.flight = { listener, origin, shrinkTo: shrink ? to : null };
  return true;
}

function flyState(elm) {
  // where @elm appears right now: its origin (viewport px) and font size (px),
  // counting the transform of a fly() in flight
  let box = getBox(elm), style = getComputedStyle(elm);
  let scale = style.transform == "none" ? 1 : new DOMMatrix(style.transform).a;
  return { x: box.x, y: box.y, font: parseFloat(style.fontSize) * scale };
}

function flyTiming(transition) {
  // Read a css transition def (as passed to animate()) for the msec durations it
  // gives a move (left/top) and a resize (font-size), and its easing. A def naming
  // no property, or `all`, covers both. Returns null if neither has a duration.
  let move = 0, scale = 0, ease = "ease";
  for (let part of transition.split(",")) {
    let tokens = part.trim().split(/\s+/);
    let time = tokens.find((t) => /^[\d.]+m?s$/.test(t));
    if (!time) continue;
    let ms = parseFloat(time) * (time.endsWith("ms") ? 1 : 1000);
    let prop = tokens.find((t) => ["left", "top", "font-size", "all"].includes(t)) ?? "all";
    if (prop != "font-size") move = Math.max(move, ms);
    if (prop != "left" && prop != "top") scale = Math.max(scale, ms);
    ease = tokens.find((t) => /^(ease|linear)/.test(t)) ?? ease;
  }
  return move || scale ? { move, scale, ease } : null;
}

function getBox(elm) {
  // cover for the overly sententious built-in getBoundingClientRect()
  return elm.getBoundingClientRect();
}

function helm(html) {
  // Create element hierarchy from html string "template".
  // The template MUST have a single,  top-level element
  // that is the return value of this function.
  let template = document.createElement("template");
  template.innerHTML = html;
  return template.content.firstElementChild;
}

function hide(elm, onElm) {
  // Common code for animating the hiding of a gui element.
  // @elm will be moved toward
  // @onElm, and collapsed to size 0 during a 500ms annimation,
  // then elm's visibility will be set hidden, and its size restored.
  // @return a promise of that (the one already made, while elm is still being hidden)
  if (elm.hiding) return elm.hiding;
  let ms = animMs(500), done;
  let hiding = elm.hiding = new Promise((resolve) => done = () => { elm.hiding = null; resolve(); });
  numb(elm, 500);
  // The animation is a single `transform` (translate + scale to nothing, about
  // elm's transform origin): compositor-only, where left/top/font-size would
  // re-layout elm every frame. elm's own left and font-size are never touched.
  animateStop(elm);
  let style = getComputedStyle(elm);
  let saved = { transform: elm.style.transform, transition: elm.style.transition };
  if (style.transform == "none") {
    // A transform makes elm the containing block of any position:fixed descendant,
    // which can re-anchor it (the "glue" bug). A shown Panel already carries one
    // (see Panel.show); for anything else, check that an identity transform leaves
    // elm's content where it was and, if not, animate the old way.
    let probe = elm.firstElementChild ?? elm;
    let was = getBox(probe);
    elm.style.transform = "translate(0px, 0px) scale(1)";
    let is = getBox(probe);
    if (Math.abs(is.x - was.x) > 0.5 || Math.abs(is.y - was.y) > 0.5) {
      elm.style.transform = saved.transform;
      hideByLayout(elm, onElm, ms, done);
      return hiding;
    }
  }
  let box = getBox(elm), onElmBox = getBox(onElm);
  let [originX, originY] = style.transformOrigin.split(" ").map(parseFloat); // Computed, so always px.
  // scale(0) collapses elm onto its transform origin: translate that point to onElm's center
  let dx = onElmBox.x + onElmBox.width / 2 - (box.x + originX);
  let dy = onElmBox.y + onElmBox.height / 2 - (box.y + originY);
  // Start and end must list the SAME transform functions. Otherwise the browser
  // interpolates them as matrices, and scale(0)'s can't be decomposed: there are
  // then no in-between frames at all, and elm just vanishes.
  elm.style.transition = "none";
  elm.style.transform = `translate(0px, 0px) scale(${style.transform == "none" ? 1 : new DOMMatrix(style.transform).a})`;
  reflow();
  elm.style.transition = `transform ${ms}ms`;
  elm.style.transform = `translate(${dx}px, ${dy}px) scale(0)`;
  schedule(ms, () => {
    elm.style.visibility = "hidden";
    elm.style.top = "-9999px";
    elm.style.transition = "unset";
    elm.style.transform = saved.transform;
    done();
  });
  return hiding;
}

function hideByLayout(elm, onElm, ms, done) {
  // hide()'s animation done with left/top/font-size, for an elm that can't take a transform. That's
  // an elm with a position:fixed descendant, which a transform would re-anchor to the elm: a Panel's
  // outer div, for one, holds its fixed .Panel__elm. A Panel escapes this only because Panel.show
  // already gives it a transform. The animation lasts @ms, after which it calls @done.
  // Probably dead code: as of 2026-11-26 no caller of hide() is known to reach it. It could only
  // be reached by hiding a Panel that was never shown, and no path is known to do that. It's kept
  // as a safety net, unverified by running.
  let fontSize = elm.style.fontSize; // this MUST come from style, NOT from getComputedStyle
  let elmBox = getBox(elm); // getBox forces layout, so this is the current (source) position
  let onElmBox = getBox(onElm);
  let offsetParentBox = elm.offsetParent ? getBox(elm.offsetParent) : { x: 0, y: 0 };
  // FROM in explicit px, derived from getBox (the SAME basis as the TO below). Do NOT
  // read getComputedStyle(elm).left here: for a position:absolute element Safari/iOS
  // returns the specified value ("auto"), not the used px. CSS can't transition from
  // "auto", so on iOS left/top snapped straight to the destination while font-size/
  // opacity still animated — the "fling plays at the destination" bug. (Chrome papers
  // over it by returning the used px from getComputedStyle.)
  let left = (elmBox.x - offsetParentBox.x) + "px";
  let top  = (elmBox.y - offsetParentBox.y) + "px";
  elm.style.left = left;
  elm.style.top = top;
  elm.style.transition = `top ${ms}ms, left ${ms}ms, font-size ${ms}ms, opacity ${ms}ms`;
  reflow();
  elm.style.left = (onElmBox.x + onElmBox.width / 2 - offsetParentBox.x) + "px"; 
  elm.style.top = (onElmBox.y + onElmBox.height / 2 - offsetParentBox.y) + "px";  
  elm.style.fontSize = 0;
  schedule(ms, () => {
    elm.style.left = left;
    elm.style.visibility = "hidden";
    elm.style.top = "-9999px";
    elm.style.transition = "unset";
    elm.style.fontSize = fontSize;
    done();
  });
}

function uniqueSvgIds(svgMarkup) {
  // iOS WebKit resolves <mask>/<clipPath> url(#id) references ambiguously when
  // the same id string appears more than once in the live document (e.g. a menu
  // cell's icon and its open panel's header embed the identical icon markup
  // simultaneously) - it can silently fail to render the masked content, while
  // other browsers tolerate the duplicate. Suffix every id (and matching url(#id)
  // reference) defined in this markup so each embedded copy is unique, regardless
  // of how many times the same icon is on screen at once.
  let ids = new Set();
  svgMarkup.replace(/\sid=\x22([^\x22]+)\x22/g, (_, id) => { ids.add(id); return ''; });
  if (ids.size === 0) return svgMarkup;
  let suffix = "-" + ++_svgId_;
  for (let id of ids) {
    svgMarkup = svgMarkup.split(`id="${id}"`).join(`id="${id}${suffix}"`);
    svgMarkup = svgMarkup.split(`url(#${id})`).join(`url(#${id}${suffix})`);
  }
  return svgMarkup;
}

function svgWrap(svgMarkup, props = {}) {
  // Returns a string that can be included in html to display the given svg markup
  // (the contents of an <svg>) wrapped in an <svg> tag, with its ids uniquified
  // (see uniqueSvgIds above) so multiple simultaneous copies (e.g. a menu cell and
  // its open panel's header showing the same icon) never collide on iOS WebKit.
  // @svgMarkup raw svg markup (e.g. one of the icon.js iconPaths values).
  // @props option object that contain overrides of the default properties defined here.
  //   Note: the (square) icon size comes from `size`, emitted as width/height ATTRIBUTES,
  //   NOT from `style`. Attributes sit below class/style in the cascade, so a caller can
  //   still override the size via `class` or `style`, but can never accidentally drop it.
  //   Previously the size lived in the default `style`, so any caller that passed its own
  //   `style` wiped it out, leaving a dimensionless <svg> — which renders at the 300x150
  //   replaced-element default on WebKit/iOS (Blink/Gecko shrink it to fit). Pass `size`
  //   (e.g. size:"3em") to resize.
  props = Object.assign(
    {
      size: "2em",
      viewBox: "0 0 24 24",
      class: "",
      type: "",
      tag: "iconSvg",
      style: "",
    },
    props
  );
  return `<svg viewBox="${props.viewBox}" width="${props.size}" height="${props.size}" class="${props.class}" style="${props.style}" data-tag="${props.tag}" >
          ${uniqueSvgIds(svgMarkup)}</svg>`;
}

function iconSvg(iconName, props = {}) {
  // Returns a string that can be included in html to display an icon whose path is defined
  // in the icon.js iconPaths object.
  // @iconName key in the iconPaths object. Falls back to the empty "Void" icon if
  // unmapped, so a bad name renders nothing instead of crashing uniqueSvgIds below.
  // @props see svgWrap above.
  return svgWrap(iconPaths[iconName] || iconPaths.Void, props);
}

async function inflate(b64GzipString) {
  // inflate the given base64-encoded-gzipped string back to
  // a string. Result is returned as promise that resolves to a blob.
  let gzipString = atob(b64GzipString);
  let gzipUint8 = new Uint8Array(gzipString.length);
  for (let i = 0; i < gzipString.length; i++) {
    gzipUint8[i] = gzipString[i].charCodeAt(0);
  }
  let gzipBlob = new Blob([gzipUint8]);
  let decompressor = new DecompressionStream("gzip");
  let decompressedStream = gzipBlob.stream().pipeThrough(decompressor);
  let chunks = [];
  let reader = decompressedStream.getReader();
  return new Promise((resolve, reject) => {
    reader.read().then(function nextChunk({ done, value }) {
      if (done) {
        return resolve(new Blob(chunks, { type: "application/javascript" }));
      }
      chunks.push(value);
      reader.read().then(nextChunk);
    });
  });
}

function listen(elms, events, func, options = {}) {
  // Expanded replacement for addEventListener.
  // @elms is either one element or an array of elements: the target(s) of addEventListener
  // @events is either one string event name of array of such
  // @func to call when event is invoked
  // @options object for each addEventListener call
  // @returns an object that can be passed to unlisten to
  //   stop listening for the event(s)
  let listeners = [];
  if (Array.isArray(elms))
    elms.forEach((elm) =>
      listeners.push(...listen(elm, events, func, options))
    );
  else if (Array.isArray(events))
    events.forEach((event) =>
      listeners.push(...listen(elms, event, func, options))
    );
  else {
    // elms is now a single elm
    options.passive = false; // ALWAYS set passive false: preventDefault option needs to work
    elms.addEventListener(events, func, options);
    // Note: both elms and events are by now known to be singletons, not Arrays
    listeners.push([elms, events, func, options]);
  }
  // returns an array of [[elm,event,func,options],[elm,event,func,options],...] that
  // can be passed to unlisten to remove the added event listeners.
  return listeners;
}

function unlisten(...listenerArgs) {
  // each listenerArg is an array of 1 or more listenerArgs,
  // and each listenerArg is an array: target, type, listenerfunc, options, thus:
  // unlisten([[target, type, func, options], [target, type, func, options],...],
  //          [[target, type, func, options], [target, type, func, options],...],
  //          ...);
  for (let listeners of listenerArgs) {
    if (listeners)
      listeners.forEach((listener) => {
        listener[0].removeEventListener(listener[1], listener[2], listener[3]);
      });
  }
}

// ── SymbolsPanel "Recent" list ────────────────────────────────────────────────
// stash.recent is a plain object mapping each Unicode codepoint character to an
// integer frequency score, e.g. { "\uE522": 45, "\uE52D": 12, ... }.  Higher
// score = used more often.  The panel displays entries sorted by score
// descending, truncated to _maxRecent_ entries (12 rows × 6 columns).
//
// mergeRecent(existing, incoming) is the single entry point for all mutations:
//   • symbol selected in panel:   mergeRecent(stash.recent, { [cp]: _recentSelectPts_ })
//   • symbol inserted into score: mergeRecent(stash.recent, { [cp]: _recentInsertPts_ })
//   • merging on score open:      mergeRecent(localStorage.recent, score.recent)
// Points are weighted so that actual insertions outrank casual browsing: at the
// default 4:1 ratio a symbol inserted 10 times (40 pts) beats one merely tapped
// ~39 times to preview it.  Both signals contribute, giving the best of both
// worlds: browsing still pre-populates the list, but genuine use dominates.
// It sums counts from both objects, then applies "normalise-on-cap":
//   • when any score reaches the cap (_maxRecent_ * 4), every score is halved
//     (integer division) and entries that fall to 0 are pruned.
// This scheme:
//   • prevents unbounded growth with no hard ceiling on raw values
//   • preserves relative rankings faithfully through each halving
//   • gives natural expiry to rarely-used symbols (score 1 → 0 → deleted)
//   • stays responsive: after halving the winner sits at half-cap, so a newly
//     favoured symbol can rise to the top within a modest number of sessions
//   • makes cross-score merging trivial: just sum and normalise
//
// The cap (_maxRecent_ * 4) scales with the list size, so changing _maxRecent_
// automatically re-tunes the normalisation cadence.  _maxRecent_ must be a
// multiple of 6 (the SymbolsPanel grid column count).
function mergeRecent(existing, incoming) {
  let merged = (existing && typeof existing === 'object') ? { ...existing } : {};
  for (let [cp, count] of Object.entries(incoming))
    if ([...cp].length <= 2) merged[cp] = (merged[cp] || 0) + count;
  if (Object.values(merged).some(v => v >= _maxRecent_ * 4)) {
    for (let k in merged) {
      merged[k] = Math.floor(merged[k] / 2);
      if (merged[k] === 0) delete merged[k];
    }
  }
  return Object.fromEntries(
    Object.entries(merged).sort((a, b) => b[1] - a[1]).slice(0, _maxRecent_)
  );
}

let _numb_ = new Map(); // numbed elm => performance.now() at which it can feel again

function numb(elm, ms) {
  // For the next @ms milliseconds, @elm and its subtree feel no pointerdown: it is swallowed, so a
  // touch on something flying across the ui neither catches it nor falls through to
  // what's underneath. The swallowing is done by main.js's onDown (the capture-phase
  // pointerdown listener on _body_, which runs ahead of every other handler) via numbed().
  // @ms is the flight's duration at normal speed, as given to animate(), and is scaled here as it
  // is there.
  ms = animMs(ms);
  if (!(ms > 0)) return; // NaN, a negative or no @ms: never numb forever by mistake.
  let until = performance.now() + Math.min(ms, 5000);
  _numb_.set(elm, Math.max(until, _numb_.get(elm) ?? 0));
}

function numbed(target) {
  // Is @target inside an element that numb() has numbed?
  let now = performance.now();
  for (let [elm, until] of _numb_) {
    if (until <= now) _numb_.delete(elm);
    else if (elm.contains(target)) return true;
  }
  return false;
}


function pnToDiv(pn, div, autoSize = true) {
  // Standard way to display a page number in a div using the Brava font,
  // or using Times Italic roman numerals for front matter. It pulls
  // data from the active score
  // @pn the page number: when number + pnOffset < 0 (front matter),
  // @div caller-supplied div to display the page number in
  // @autoSize when true,the div's font size is adjusted down from 30px so that the
  //   page number will fit the div without overflow.
  let prelim = _score_?.numbers?.prelim ?? 0;
  let roman = pn - prelim <= 0;
  div.style.fontFamily = roman ? "Times" : "Brava";
  div.style.fontStyle = roman ? "italic" : "normal";
  // The time-sig digits (E080-E089) now carry real advance widths (set by
  // build_brava() in build_font.py), so they flow as normal text — no
  // letter-spacing hack, which also fixes the multi-digit overlap/blank on iOS.
  div.style.letterSpacing = "normal";
  if(!roman) div.style.paddingTop = 0 ; // keeps Brava's digits better centred
  let str = pnToString(pn, true);
  // Page numbers are exempt from the browser's auto-translation (which Podium relies on
  // for i18n): it turns both roman numerals (e.g. "vi", "mix") and Brava's digit glyphs
  // (private-use code points, meaningless to a translator) into garbage, e.g. "NaN".
  div.translate = false;

  if (autoSize && div.offsetWidth > 0) {
    // Determine font size needed so str will fit within 90% of the div's width
    let elm = helm(
      `<div style="visibility:hidden;position:absolute">${str}</div>`
    );
    elm.style.fontFamily = div.style.fontFamily;
    elm.style.fontStyle = div.style.fontStyle;
    elm.style.fontSize = 30 / _smallScreen_ + "px"; // max font size we allow
    _body_.append(elm);

    if (elm.offsetWidth > div.offsetWidth * 0.9) {
      let targetWidth = div.offsetWidth * 0.9;
      let currentFontSize = parseInt(elm.style.fontSize);
      let scaleFactor = targetWidth / elm.offsetWidth;
      elm.style.fontSize = Math.floor(currentFontSize * scaleFactor) + "px";
    }

    div.style.fontSize = elm.style.fontSize;
    elm.remove();
  }
  div.textContent = str;
  return div;
}

function pnToHtml(pn, numbers) {
  // pnToString(pn) as html for embedding in translatable text (e.g. "Page: iv"), with
  // the page number itself exempt from auto-translation: see pnToDiv().
  return noTranslate(pnToString(pn, false, numbers));
}

function noTranslate(html) {
  // @return @html wrapped s.t. the browser's auto-translation leaves it alone.
  return `<span translate="no">${html}</span>`;
}

function docUrl(name) {
  // The address of PODIUM's document @name (such as "Guidebook.html" or "releaseNotes.html"), on
  // the site PODIUM was loaded from: a relative address, so that each site opens its own copy (the
  // preview site its preview, the dev server its working copy). The browser extension is the
  // exception: it runs from chrome-extension://, and doesn't carry the documents, so it opens the
  // published ones.
  return typeof chrome !== "undefined" && chrome.runtime?.id ? `https://studiop5.org/${name}` : name;
}

function pnToString(pn, useSMuFL = false, numbers = _score_?.numbers) {
  //  This function implements a convention for converting a page number:
  //  @pn, into a string for displaying to the user, potentially
  //   converting the pn to a Roman Numberal.
  //
  // Pages 1..prelim are presented as lower-case roman numerals, as is
  // traditionally done for "front matter" pages in book publishing.
  // A pn of 0 or below (transient values can occur mid-gesture, e.g.
  // overscroll) is clamped to 0 and renders as an empty string.
  //
  // @useSMuFL when true, resulting string is designed to be
  // displayed using a SMuFL compliant font using "time signature"
  // glyphs unavailable in other fonts.  Roman numeral algo adapted,
  // with thanks, from:
  // August@https:/\/stackoverflow.com/questions/9083037/convert-a-number-into-a-roman-numeral-in-javascript
  //
  // @numbers the Numbers settings ({prelim, first}) to number by: the score's, unless
  // another's (e.g. a pdf to merge: see layout.js)
  let prelim = numbers?.prelim ?? 0;
  let first = numbers?.first ?? 1;

  pn = parseInt(pn);
  prelim = parseInt(prelim);
  first = parseInt(first);
  let str = "";
  if (pn <= prelim) {
    if (pn < 0) pn = 0; // negative q would make repeat() below throw
    let roman = {
      m: 1000,
      cm: 900,
      d: 500,
      cd: 400,
      c: 100,
      xc: 90,
      l: 50,
      xl: 40,
      x: 10,
      ix: 9,
      v: 5,
      iv: 4,
      i: 1,
    };

    for (let i of Object.keys(roman)) {
      let q = Math.floor(pn / roman[i]);
      pn -= q * roman[i];
      str += i.repeat(q);
    }
  } else str = "" + (pn + first - prelim - 1);
  if (!useSMuFL) return "" + str;
  // Convert the digits in str to Brava's time-signature digits (U+E080 to U+E089, SMuFL's
  // timeSig0 to timeSig9); any other characters are kept as they are.
  let encoded = "";
  for (let i = 0; i < str.length; i++) {
    // 48 is ascii "0" character
    let code = str.charCodeAt(i);
    if (code >= 48 && code <= 57)
      // i.e. in "0"-"9".  if useSMuFL,use SMuFL code point for corresponding
      // "tuple" font numbers, otherwise just plain ascii
      encoded += String.fromCodePoint(useSMuFL ? code - 48 + 57472 : code);
    else encoded += String.fromCodePoint(code); // use roman numeral character
  }
  return encoded;
}

css(
  "ptrMsg",
  `
   .ptrMsg {
      position: absolute;
      width: fit-content;
      height: fit-content;
      pointer-events: none;
      transition: opacity ease-out calc(${_gsgs_}ms * var(--anim));
      z-index: var(--z-topmost);
      background-color: var(--body-bg);
   }`
);

function ptrMsg(e, msgFunc, styles) {
  // This function creates a div that follows the pointer while
  // displaying a message. It displays the message s.t. it is not
  // obscured by the pointer: normally, above the pointer, but
  // to the left or right of the pointer as the pointer approaches
  // the top of the screen, etc.  In some cases, the ptrMsg will
  // have an embedded string "..." which we remove: the idea is that
  // some sliders don't have room for a lot of text, so they display
  // "...".  The slider then deletes all chars following the 3 dots,
  // whereas here we delete the 3 dots and show the following chars,
  // ex. a...b c d e shows a a... in the slider, but as a b c d e
  // in the ptrMsg. 
  let div = helm(`<div class="ptrMsg floatingMsg" style="${styles}"></div>`);
  // An open modal dialog, such as Merge with its page sliders, hides everything outside it, so in
  // one the message goes inside the dialog. There it's position:fixed, so that its coordinates are
  // still the viewport's, the same as the pointer's, and the dialog doesn't clip it.
  let dlg = e.target.closest?.("dialog[open]");
  if (dlg) div.style.position = "fixed";
  (dlg || _body_).append(div);

  // Track maximum width to prevent shrinking when digit count changes
  let maxWidth = 0;

  // when pointer is not a mouse, double distance between it and the div,
  // so, for example, user's finger doesn't obscure ability to read div msg
  let expander = e.pointertype == "mouse" ? 1 : 2;
  let put = (ev) => {
    let result = msgFunc(ev, div);
    if (result) div.innerHTML = result.replace("...","") ; // remove "...continuation

    // Measure true content width (only clear minWidth if it's already set)
    if (maxWidth > 0) div.style.minWidth = "";
    let b = getBox(div);
    let contentWidth = b.width;
    let hg = b.height;

    // Update maxWidth and set minWidth constraints
    if (contentWidth > maxWidth) {
      maxWidth = contentWidth;
      div.style.minWidth = maxWidth + "px";
    } else if (maxWidth > 0) {
      div.style.minWidth = maxWidth + "px";
    }

    // Use maxWidth for positioning to prevent tooltip from jumping
    let wd = maxWidth;
    let [left, top] = [ev.clientX - wd / 2, ev.clientY - hg * expander];
    left = clamp(left, 0, innerWidth - div.offsetWidth);
    top = clamp(top, 0, innerHeight - hg);
    // prevent readout from going offscreen or under pointer
    if (top < hg) {
      if (ev.clientX < innerWidth / 2)
        left += ((1 - top / hg) * _pxPerEm_ * 10) / 2;
      else left -= ((1 - top / hg) * _pxPerEm_ * 10) / 2;
    }
    Object.assign(div.style, {
      left: left + "px",
      top: top + "px",
    });
  };

  put(e);

  let mv = listen(_body_, "pointermove", (emv) => put(emv));

  let done = listen(
    _body_, "pointerup",
    (eup) => {
      unlisten(done);
      put(eup);
      div.style.opacity = 0;
      delayMs(animMs(_gsgs_), () => div.remove());
      unlisten(mv);
    }
  );
  return div;
}

function pxToEm(px, elm) {
  // convert px to em, deriving object's em size from given elm
  return parseFloat(px) / parseFloat(getComputedStyle(elm).fontSize) + "em";
}

function reflow() {
  // access offsetWidth to force browser reflow
  void _body_.offsetWidth;
}
function rotatePoint(pX, pY, cX, cY, theta) {
  // rotate point pX,Py theta rads counterclockwise about cX,Cy,
  // returning result as a point object of the form {x:<xVal>, y:<yVal>}
  let s = Math.sin(theta);
  let c = Math.cos(theta);
  pX -= cX;
  pY -= cY;
  return { x: pX * c - pY * s + cX, y: pX * s + pY * c + cY };
}


String.prototype.format = function () {
  // String formatter taken from stack overflow, see
  // https:/\/stackoverflow.com/questions/610406/javascript-equivalent-to-printf-string-format
  let str = this.toString();
  if (arguments.length) {
    let t = typeof arguments[0];
    var args =
      "string" == t || "number" == t
        ? Array.prototype.slice.call(arguments)
        : arguments[0];
    for (let key in args) {
      str = str.replace(new RegExp("\\{" + key + "\\}", "gi"), args[key]);
    }
  }
  return str;
};

function strToHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++)
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

function toast(innerHtml, addClass=null, duration=null,) {
  // display a "toast", i.e. a brief message that automatically dismisses
  // after _gs_ msecs.
  // @param innerHtml the html content of the toast.
  // @param addClass optional additonal css class
  // @param duration optional float that replaces _gs_ as duration basis
  if(document.getElementById("toast")) return ; // only 1 toast at a time!
  let dur = duration ? duration: _gs_ ;
  let elm = helm(
    `<div id="toast" style="position:absolute;pointer-events:none;display:flex;justify-content:center;align-items:center;height:100vh;width:100vw;pointer-events:none">
       <div class="floatingMsg" style="z-index:var(--z-toast);position:absolute;width:fit-content;height:fit-content;opacity:0;transition:opacity ${animMs(dur)}ms ease-in">${innerHtml}</div>
     </div>`
  );
  if(addClass) elm.firstElementChild.classList.add(addClass) ;
  _body_.append(elm);
  delay(1, () => elm.firstElementChild.style.opacity = "1");
  delayMs(dur * 2.5, () => elm.firstElementChild.style.opacity = "0");
  delayMs(dur * 3.5, () => elm.remove());
}
