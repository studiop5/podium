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

import { animate, animMs, ButtonGroup, clamp, clearChildren, css, dataIndex, delay, delayMs, dialog, Drag, dragScroll, getBox, helm, hide, iconSvg, listen, schedule, Schedule, SliderGroup, Surface, TabView, toast, unlisten, pxToEm, noTranslate,} from "./common.js";
import { pianoSamples } from "./sample.js";
import { panels, ScreenPanel, Select } from "./panel.js";
import { escapeHtml } from "./file.js";
import { Yin } from "./yin.js";
import { Layout } from "./layout.js";
export { Review, Metronome, Clock, Stopwatch, Piano, Volume };

// -skip


/**
class Actx
    Shared audio context object
**/

class Actx {

  static instance = null;

  static get() {
    if(Actx.instance == null) Actx.instance = new Actx();
    return [Actx.instance.actx, Actx.instance.bus];
  }

  constructor() {
    this.actx = new AudioContext();
    let volume = new GainNode(this.actx);
    volume.gain.setValueAtTime(_menu_.rings.more.cells.volume.stash.volume, this.actx.currentTime);
    volume.connect(this.actx.destination);    
    listen(_body_, "VOLUME", (e) => volume.gain.setValueAtTime(e.detail, this.actx.currentTime));
    this.bus = new DynamicsCompressorNode(this.actx, {
      threshold: -50, knee: 40, ratio: 12, attack: 0, release: 0.25,
    });
    this.bus.connect(volume);
    listen(document, 'visibilitychange', () => {

      if(!document.hidden) {
         if(this.actx.state == "suspended") this.actx.resume().catch(() => {
           // Promise.reject(new Error("Can't resume")).catch(() => { // alternate code for testing
           dialog(`Audio resources are currently in use by another tab or window.<br><br>To restore audio:
             <br>• Close other tabs using audio
             <br>• Or switch to those tabs and stop their audio
             <br>Then click retry`,
             { Retry: { svg: "Undo" }, Cancel: { svg: "Cancel" } },
             (e, prop, tag, args) => {
               args.close();
               if (tag == "Retry") document.dispatchEvent(new Event("visibilitychange"));
               else { // close any open Piano, Metronome, or Review panels.
                 let msg = "";
                 if(panels.metronome) { panels.metronome.close(); msg += "Closed Metronome. ";}
                 if(panels.piano) { panels.piano.close(); msg += "Closed Piano. "; }
                 if(panels.review) { panels.review.close(); msg += "Closed Review. ";}
                 if(msg.length > 0) toast("Note: " + msg);
               }
             }
           );
         });
      }
      else if(this.actx.state == "running") this.actx.suspend();
    });
    listen(window, 'beforeunload', () => {
      if(this.actx && this.actx.state != 'closed') this.actx.close();
    });
  }

}

/**
class Piano
   Implements a Panel that shows a playable, configurable keyboard.
   Adapted from a Codepen by Philip Zastrow, codepen.io/zastrow, ../licenses/zastrow_css_piano.txt
*/


// Conversion functions for cents <-> hz, where 0 cents <-> 440 hz,
// -1200 cents <-> 220 hz, 1200 cents <-> 880hz, etc etc
let centsToHz = (cents) => Math.pow(2, cents / 1200) * 440;
let hzToCents = (hz) => 1200 * Math.log2(hz / 440);

class Piano {
  closed = false;
  static css = css(
    "Piano",
    `
    .Piano__keyboard {
      display:flex;
      position:relative;
      width:max-content;
      flex-shrink:0; /* keep full width; otherwise the body's flexbox shrinks
                        this element to the panel width, so offsetWidth (used as
                        the range button's bounds) collapses and scroll offset calculation fails */
    }
    .Piano__key-white {
      flex-shrink:0;
      height:16em;
      width:4em;
      z-index:1;
      box-sizing: border-box;
      border-top:.06em solid transparent; 
      border-left:.06em solid #bbb;
      border-bottom:.06em solid #bbb;
      border-radius:0 0 .3em .3em;
      box-shadow:-.06em 0 0 #fffc inset,0 0 .3em #ccc inset,0 0 .18em #0003;
      background:linear-gradient(to bottom,#eee 0%,#fff 100%);
      touch-action: manipulation; 
      user-select: none;
    }
    .Piano__key-white:active, .Piano__key-white.pressed {
      border-top:.06em solid #777;
      border-left:.06em solid #999;
      border-bottom:.06em solid #999;
      box-shadow:.18em 0 .18em #0000001a inset,-.3em .3em 1.2em #0003 inset,0 0 .18em #0003;
      background:linear-gradient(to bottom,#fff 0%,#e9e9e9 100%); 
      touch-action: manipulation; /* removes 300ms delay  browsers add for touch interactions (waiting to see if it's a double-tap) */
    }
    /* while the pitch detector is on, each C is labeled with its octave, so you know where you are */
    .Piano__key-white[data-c-spn] {
      position:relative;
    }
    .Panel:has(.Piano__button-active[data-tag="pitch"]) .Piano__key-white[data-c-spn]::after {
      content:attr(data-c-spn);
      position:absolute;
      bottom:.6em;
      width:100%;
      text-align:center;
      font-size:.9em;
      color:#999;
      pointer-events:none;
    }
    .Piano__key-black {
      flex-shrink:0;
      height:8em;
      width:2em;
      margin:0 0 0 -1em;
      z-index:2;
      box-sizing: border-box;
      border:.06em solid #000;
      border-radius:0 0 .18em .18em;
      box-shadow:-.06em -.06em .18em #fff3 inset,0 -.3em .18em 3px #0009 inset,0 .18em .24em #00000080;
      background:linear-gradient(45deg,#222 0%,#555 100%);
      touch-action: manipulation;
      user-select: none;
    }
    .Piano__key-black:active, .Piano__key-black.pressed {
      box-shadow:-.06em -.06em .18em #fff3 inset,0 -.18em .18em 3px #0009 inset,0 .06em .18em #00000080;
      background:linear-gradient(to right,#444 0%,#222 100%);
      touch-action: manipulation;
    }
    .a,.b,.d,.e,.g {
      margin:0 0 0 -1.16em
    }
    /* piano buttons (options, pedaldown/up, pitch, repeat) are surrounded by a larger "holder" button that makes their
       touch area bigger: this helps on  small screens where they are otherwise hard to touch. They sit close
       to the title (out to 7.4em each side), leaving the header's ends free to grab and drag the panel. The
       inner pair sit far enough out that the gaps between buttons and title are about equal (for "Piano") */
    .Piano__button-holder { 
      position: absolute;
      font-family: Brava;
      height: 4em;
      width: 3.2em;
      top: -.5em;
    }
    .Piano__button {
      position: absolute;
      font-family: Brava; 
      height: 2em;
      width: 2em;
      top: calc(50% - 1em);
      left:calc(50% - 1em);
      border-radius: 100%;
      background: #eee6;
      color: #000;
    }
    .Piano__button-active {
      background: #3336;
   }
    /* The settings: one strip of controls lying over the tops of the keys, shorter than the black
       keys (8em) so the rest of the keys still play, and dragged left and right to bring a control
       into view (see buildOptions). Slightly see-through, so the keys show through it. */
    .Piano__options {
      position:absolute;
      top:0;
      left:0;
      z-index:150;
      display:flex;
      align-items:center;
      height:7em;
      font-size:.75em;
      white-space:nowrap;
      /* See-through by its background's alpha, and shadowed by a box-shadow: no opacity and no
         filter, either of which makes WebKit composite the strip and all in it as one image, and
         on iOS a drop-down's list, which hangs below the strip, then leaves streaks behind as it
         closes (as a filter did on panels: see Panel's css). Don't add either back. */
      background: color-mix(in srgb, var(--panel-bg) 94%, transparent);
      border-radius:0 0 var(--border-radius) var(--border-radius);
      box-shadow: var(--panel-inset-shadow), 0 .15em .3em #0005;
      color: var(--body-color);
      visibility:hidden;
      transform:translateY(-100%); /* closed: slid up under the header (see showOptions) */
      touch-action:none;
    }
    /* the Piano's header is above the strip, which slides out from under it */
    [data-tag="PianoPanel"] .Panel__header {
      position:relative;
      z-index:151;
    }
    /* a group of controls that belong together, set apart from the next by a thin rule */
    .Piano__group {
      display:flex;
      align-items:center;
      gap:1.5em;
      height:100%;
      padding:0 1.5em;
      box-sizing:border-box;
    }
    .Piano__group + .Piano__group {
      border-left:.08em solid #0002;
    }
    .Piano__group .SliderGroup {
      width:13em;
    }
    .Piano__group .SliderGroup--grid {
      width:24em;
    }
    /* Where the strip runs on past the Piano's edge, its content fades into its own background
       there (see placeStrip), whatever the content's color: a sign that there's more to drag into
       view. A see-through mask would fade light controls into the white keys below, unseen, and
       would clip the drop-downs' lists to the strip. */
    .Piano__fade {
      position:absolute;
      top:0;
      height:100%;
      width:6em;
      z-index:1;
      pointer-events:none;
      display:none;
      background:linear-gradient(to right, color-mix(in srgb, var(--panel-bg) 94%, transparent), #0000);
    }
    .Piano__fade-right {
      background:linear-gradient(to left, color-mix(in srgb, var(--panel-bg) 94%, transparent), #0000);
    }
    .Piano__select {
      width:14em;
      text-align:left;
    }
    .Piano__label {
      font-size:var(--font-size-sm);
      color:var(--label-color);
      margin:0 0 .3em .2em;
    }
    `
  );

  // temperaments are encoded as a cents offset from first tone of a chromatic octave
  temperaments = {
    Equal: [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200],
  };

  tunings = {
    // Definitions from github.com/djensenius/tune.ts/tree/main/src/tune
    Meanquar: { description: "1/4-comma meantone scale. Pietro Aaron's temp. (1523). 6/5 beats twice 3/2", frequencies: [261.6255653006, 273.37431312998, 292.50627485027, 312.977175335, 327.03195662575, 349.91912034749, 365.63284274659, 391.22147055517, 408.78994578219, 437.39890198442, 468.01003810189, 489.02683710225, 523.2511306012], name: "Meanquar" },
    Werck3: { description: "Andreas Werckmeister's temperament III (the most famous one, 1691)", frequencies: [261.6255653006, 275.62199471997, 292.34127285051, 310.07474405997, 327.77163799145, 348.83408706747, 367.49599295996, 391.11111150212, 413.43299207996, 437.02884834934, 465.11211608996, 491.65745674141, 523.2511306012], name: "Werck3" },
    Kirnberger: { description: "Kirnberger's well-temperament, also called Kirnberger III, letter to Forkel 1779", frequencies: [261.6255653006, 275.62199471997, 292.50627485027, 310.07474405997, 327.03195662575, 348.83408706747, 367.91095120397, 391.22147055517, 413.43299207996, 437.39890198442, 465.11211608996, 490.54793493862, 523.2511306012], name: "Kirnberger" },
    Young: { description: "Thomas Young's second temperament (letter of 1799, corrected 1807), also Luigi Malerbi nr.2 (1794)", frequencies: [261.6255653006, 275.62199471997, 293.00227310437, 310.07474405997, 328.14198392915, 348.83408706747, 367.49599295996, 391.5530240856, 413.43299207996, 438.51190905657, 465.11211608996, 491.10256480205, 523.2511306012], name: "Young" },
    // The temperaments below were computed from their published definitions: start at the first
    // note named and go up a chain of fifths, each either pure (3:2) or narrowed by the stated
    // fraction of a comma. The last fifth, back to the starting note, takes whatever is left over to
    // close the circle: in Pythagorean and meantone tuning, that's the out-of-tune "wolf" fifth.
    Pyth: { description: "Pythagorean: pure fifths from Eb to G#, the wolf fifth G#-Eb", frequencies: [261.6255653006, 279.38237857051, 294.32876096317, 310.07474405997, 331.11985608357, 348.83408706747, 372.50983809402, 392.4383479509, 419.07356785577, 441.49314144476, 465.11211608996, 496.67978412536, 523.2511306012], name: "Pyth" },
    MeanquarAb: { description: "1/4-comma meantone with Ab for G#: fifths from Ab to C#, the wolf C#-Ab", frequencies: [261.6255653006, 273.37431301368, 292.50627433198, 312.97717616685, 327.03195662575, 349.9191206575, 365.63284291497, 391.22147020857, 418.60090448096, 437.39890082188, 468.01003893116, 489.02683776071, 523.2511306012], name: "MeanquarAb" },
    Meansixth: { description: "1/6-comma meantone: fifths from Eb to G# each 1/6 syntonic comma narrow, the wolf G#-Eb", frequencies: [261.6255653006, 275.36250676444, 293.1125125397, 312.00669262077, 328.38895124268, 349.55706831708, 367.91095120397, 391.6266762872, 412.18947075896, 438.75941149796, 467.04206398959, 491.5646273209, 523.2511306012], name: "Meansixth" },
    Vallotti: { description: "Vallotti, as now commonly tuned (Tartini 1754): F-C-G-D-A-E-B each 1/6 Pythagorean comma narrow, the rest pure", frequencies: [261.6255653006, 276.24519201072, 293.00227281144, 310.77584101206, 328.14198327304, 349.62282113857, 368.32692268096, 391.55302388988, 414.36778801608, 438.51190839898, 466.16376151809, 491.10256357462, 523.2511306012], name: "Vallotti" },
    Lehman: { description: "Bradley Lehman's Bach temperament (2005): F-C-G-D-A-E 1/6 Pythagorean comma narrow, E-B-F#-C# pure, C#-G#-D#-A# 1/12 narrow, Bb-F 1/12 wide", frequencies: [261.6255653006, 276.86979838663, 293.00227281144, 310.77584101206, 328.14198327304, 349.62282113857, 369.15973118218, 391.55302388988, 414.83597829611, 438.51190839898, 465.63764191067, 492.21297490957, 523.2511306012], name: "Lehman" },
  };

  elm = helm(`<div style="justify-content:flex-start;display:flex;position:relative;" data-tag="body">
                <div data-tag="keyboard" class="Piano__keyboard">${this.buildKeyboard()}</div>
                <div data-tag="options" class="Piano__options"></div>
             </div>`);

  sustaining = false;
  tuning = false;
  repeater = new Schedule(); // repeats notes while tuning
  damper = new Schedule(); // damps repeated notes while tuning
  looper = new Schedule(); // stops looping of oboe sample while tuning

  horizontalDragConstraint = {
    min: 0,
    max: 0,
  };

  constructor(panel, cell) {
    this.panel = panel;
    this.cell = cell;
    this.pointerKeys = new Map();
    Object.assign(this, dataIndex("tag", this.elm));
    this.c4Elm = dataIndex("sample", this.elm)["60/0"];

    // complete the temperaments table with several historical tunings
    // by converting frequency ratios to cents
    let toCents = (num, den) => 1200 * Math.log2(num / den);
    for (let [key, val] of Object.entries(this.tunings)) {
      let cents = [0];
      for (let i = 0; i < 12; i++) {
        cents.push(toCents(val.frequencies[i + 1], val.frequencies[i]) + cents[i]);
      }
      // The tunings are given from C. Shift each so its A is where equal temperament's is: A then
      // sounds at the Pitch setting's A in every temperament, and the other notes move around it.
      let shift = cents[9] - 900;
      this.temperaments[key] = cents.map((c) => c - shift);
    }

    // pedal button...swaps Pedal and PedalUp icons
    let pedalDownButton = helm(
      `<div class="Piano__button-holder" style="right: calc(50% + 1.5em)">
        ${iconSvg("Pedal", { tag: "pedal", class: "Piano__button" })}</div>`);
    let pedalUpButton = helm(
      `<div class="Piano__button-holder" style="right: calc(50% + 1.5em)">
        ${iconSvg("Pedal Up", {tag: "pedalup", class: "Piano__button" })}</div>`);

    this.panel.header.append(pedalDownButton);

    this.panel.listeners.push(
      listen(pedalDownButton, ["pointerdown", "spacebar"], (e) => {
        e.stopPropagation();
        e.taken = true ;
        this.sustaining = true;
        pedalDownButton.replace(pedalUpButton);
      })
    );

    this.panel.listeners.push(
      listen(pedalUpButton, ["pointerdown", "spacebar"], (e) => {
        e.stopPropagation();
        e.taken = true ;
        this.sustaining = false;
        pedalUpButton.replace(pedalDownButton);
      })
    );
    Object.assign(this, { pedalDownButton, pedalUpButton });

    this.panel.listeners.push(
      listen(document, ["keydown", "keyup"], (e) => {
        if (e.key == " " && !e.repeat && !e.target.closest?.("input, textarea, [contenteditable]")) {
          let e2 = new PointerEvent("spacebar");
          if (e.type == "keydown") pedalDownButton.dispatchEvent(e2);
          else pedalUpButton.dispatchEvent(e2); // keyup
        }
      })
    );

    // options button
    this.optionsButton = helm(
      `<div class="Piano__button-holder" style="right: calc(50% + 4.2em)">
        ${iconSvg("Options", { tag: "options", class: "Piano__button" })}` );
    this.panel.header.append(this.optionsButton);

    this.panel.listeners.push(
      listen(this.optionsButton, "pointerdown", (e) => {
        e.stopPropagation();
        e.taken = true ;
        this.showOptions(!this.optionsButton.firstElementChild.classList.contains("Piano__button-active"));
      })
    );

    // repeater: control that repeats key press every 2 seconds
    // as an tuning aid. Must be an ivar: used on keyboard noteOn.
    this.repeatButton = helm(
      `<div class="Piano__button-holder" style="left: calc(50% + 4.2em)">
        ${iconSvg("Repeat", { tag: "tune", class: "Piano__button" })}</div`);
    this.panel.header.append(this.repeatButton);
    this.panel.listeners.push(
      listen(this.repeatButton, "pointerdown", (e) => {
        e.stopPropagation();
        e.taken = true ;
        this.repeatButton.firstElementChild.classList.toggle("Piano__button-active");
        this.tuning = this.repeatButton.firstElementChild.classList.contains("Piano__button-active");
        if (this.repeatScheduler) {
          this.repeatScheduler.cancel();
          this.repeatScheduler = null;
        }
      })
    );

    // pitch tracker button
    this.pitchButton = helm(
      `<div class="Piano__button-holder" style="left: calc(50% + 1.5em)">
        ${iconSvg("TuningFork", { tag: "pitch", class: "Piano__button" })}` );
    this.panel.header.append(this.pitchButton);

    this.panel.listeners.push(
      listen(this.pitchButton, "pointerdown", (e) => {
        e.stopPropagation();
        e.taken = true ;
        // A greyed-out button still says why when it's tapped.
        if (this.micMissing) return dialog("No microphone was found.", { OK: { svg: "OK" } });
        if (this.yinFailed) return dialog("The pitch detector couldn't start.", { OK: { svg: "OK" } });
        this.marker.remove();
        if (this.pitchButton.firstElementChild.classList.contains("Piano__button-active")) {
          this.pitchButton.firstElementChild.classList.remove("Piano__button-active");
          this.yin.stop();
        } else {
          this.pitchButton.firstElementChild.classList.add("Piano__button-active");
          // A mike can be listed but unusable (permission denied, held by another app, muted):
          // revert the button and tell the user. The one used is tried first next time.
          this.yin.start(this.cell.stash.mic).then((id) => {
            if (id) this.cell.stash.mic = id;
          }).catch((err) => {
            if(this.closed) return;
            this.pitchButton.firstElementChild.classList.remove("Piano__button-active");
            dialog(
              err.name == "NotAllowedError" ? "Microphone access was denied.<br><br>Allow this site to use the microphone in the browser's settings." :
              err.name == "MutedError" ? "Every microphone is muted.<br><br>Unmute one in your system's sound settings." :
              "No usable microphone was found.<br><br>Check that one is connected and not in use by another app.",
              { OK: { svg: "OK" } });
          });
        }
      })
    );

    // Disable the pitch detector when no microphone is present. devicechange
    // fires on hot-(un)plug, so the button enables the moment a mike is
    // connected, and detection stops cleanly if the mike disappears mid-use.
    let updateMicAvailability = async () => {
      let hasMic = false;
      try {
        let devices = await navigator.mediaDevices.enumerateDevices();
        hasMic = devices.some((d) => d.kind == "audioinput");
      } catch (e) {} // no mediaDevices API: stay disabled
      if(this.closed) return;
      this.micMissing = !hasMic;
      this.pitchButton.style.opacity = hasMic && !this.yinFailed ? "" : "0.35";
      if (!hasMic && this.pitchButton.firstElementChild.classList.contains("Piano__button-active")) {
        this.pitchButton.firstElementChild.classList.remove("Piano__button-active");
        this.marker.remove();
        this.yin?.stop();
      }
    };
    updateMicAvailability();
    if (navigator.mediaDevices?.addEventListener)
      this.panel.listeners.push(listen(navigator.mediaDevices, "devicechange", updateMicAvailability));

    // The tuner's marker, placed on the key of the note heard: a whole note, with the cents it's
    // off below it. A note with no key of its own is shown on the key an octave away, with
    // Bravura's 8va above the marker (the note sounds an octave above the key) or 8ba below it (an
    // octave below). The two are placed outside the marker, so they never move it on its key, and
    // are small enough to fit a white key's width between its black neighbours.
    this.marker = helm(`<div style="z-index:1000;position:relative;top:50%;left:calc(50% - 1.75em);width:3.5em;
        display:flex;flex-direction:column;align-items:center;pointer-events:none;">
      <div data-tag="alta" style="position:absolute;bottom:100%;font-family:Brava;font-size:1.2em;line-height:1;display:none;">\uE511</div>
      <div style="font-family:Brava;font-size:3.5em;line-height:1;">\uE0A2</div>
      <div data-tag="cents" style="font-size:0.8em;font-weight:bold;margin-top:-0.3em;"></div>
      <div data-tag="bassa" style="position:absolute;top:100%;font-family:Brava;font-size:1.2em;line-height:1;display:none;">\uE513</div>
    </div>`);

    delay(1, async() => {
      if(this.closed) return;
      let [actx] = Actx.get();
      this.yin = new Yin((arg) => {
        if (!this.pitchButton.firstElementChild.classList.contains("Piano__button-active")) {
          this.marker.remove();
          return;
        }
        // The keyboard decides which notes are shown: a note with a key of its own is shown on it,
        // and one with no key, but a key an octave away, is shown there, marked 8va or 8ba (see the
        // marker). The pitch detector reports notes this far beyond the keys (see yin-worklet.js).
        let keys = dataIndex("midi", this.elm), midi = arg.midi, ottava = 0;
        if (arg.freq > 0 && !keys["" + midi]) {
          if (keys["" + (midi - 12)]) { midi -= 12; ottava = 1; }
          else if (keys["" + (midi + 12)]) { midi += 12; ottava = -1; }
        }
        let key = arg.freq > 0 ? keys["" + midi] : null;
        let parts = dataIndex("tag", this.marker);
        if(key) {
          parts.alta.style.display = ottava == 1 ? "" : "none";
          parts.bassa.style.display = ottava == -1 ? "" : "none";
          let isBlack = [1,3,6,8,10].includes(midi % 12);
          this.marker.style.color = isBlack ? "#ffffff" : "#000000";
          this.marker.style.textShadow = isBlack ? "0 0 2px #000000, 0 0 4px #000000" : "none";
          this.marker.style.top = isBlack ? "30%" : "50%";
          this.marker.style.opacity = 0.5 + (arg.confidence || 0.3) * 0.5;
          parts.cents.innerText = arg.cents;
          key.append(this.marker);
          // Bring the key into view, once the same one is heard twice running (so a
          // stray reading doesn't throw the keys about)
          if (midi == this.heardMidi) this.showKey(key);
          this.heardMidi = midi;
        } else if (arg.freq > 0) {
          // A note too far beyond the keys to show, even an octave away: show nothing, rather than
          // leave the marker on the last key, where it would pass for a reading of that note.
          this.marker.remove();
          this.heardMidi = null;
        } else {
          // Silence: the marker fades where it is, showing the last note heard.
          this.marker.style.color = "#808080";
          this.marker.style.opacity = "0.3";
        }
      });
      try {
        await this.yin.init(actx);
        this.syncTuner();
      } catch(error) {
        this.yin.release();
        this.yinFailed = true;
        if(!this.closed) {
          this.pitchButton.style.opacity = "0.35";
          console.error("Pitch detector initialization failed:", error);
        }
      }
    });
    this.buildAudio();
    this.buildOptions();
  }

  destructor() {
    this.closed = true;
    if(this.activeNotes) {
      this.activeNotes.forEach((note, tag) => {
        if(note.source) {
          note.source.stop();
          note.source.disconnect();
        }
        if(note.envelope) note.envelope.disconnect();
      });
      this.activeNotes.clear();
    }
    this.repeater.cancel();
    this.damper.cancel();
    this.looper.cancel();
    if (this.yin) this.yin.release();
  }

  // Build the web audio pipeline for the keyboard
  async buildAudio() {
    this.activeNotes = new Map();
    let [actx, bus] = Actx.get();
    if (actx.state === 'suspended') actx.resume().catch(() => {});

    // decode audio samples, if not already decoded: we check only middle C
    if(!(pianoSamples[60] instanceof AudioBuffer)) Object.keys(pianoSamples).forEach(async (key) => {
      let noteSamples = pianoSamples[key];
      let len = noteSamples.length;
      let bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = noteSamples.charCodeAt(i);
      actx.decodeAudioData(bytes.buffer, (res) => (pianoSamples[key] = res));
    });

    let noteOff = (tag, force=false) => {
      // Lift the key on screen when it's released, even if the pedal keeps its note sounding, as a
      // real piano's key comes up. The exception is a latched steady tone (Organ or Tuning Fork with
      // the pedal down: see the key press handler): its key stays down for as long as it sounds.
      let latched = !force && this.sustaining && this.cell.stash.timbre != "piano";
      let keyElm = this.keyboard.querySelector(`[data-sample="${tag}"]`);
      if (keyElm && !latched) keyElm.classList.remove("pressed");

      let note = this.activeNotes.get(tag);
      if(note && (force || !(this.sustaining || this.tuning)))  {
        note.envelope.gain.setTargetAtTime(0, actx.currentTime, 0.015);
        this.activeNotes.delete(tag);
        schedule(100, () => note.source.stop());
      }
    }

    this.panel.listeners.push(listen([this.pedalUpButton, this.repeatButton], ["pointerdown","spacebar"], (e)=> {
       this.activeNotes.forEach((note, tag) => noteOff(tag, true));
       this.repeater.cancel();
       this.damper.cancel();
       this.looper.cancel();
    }));


    let noteOn = (midiOffset) => {
      let [midiNum, centsOffset] = midiOffset.split("/");
      let timbre = this.cell.stash.timbre, piano = timbre == "piano";
      let now = actx.currentTime;
      let source;

      // Create an envelope using a GainNode to ramp up/down notes gracefully.
      let envelope = new GainNode(actx);

      // define the source node: oscillator or audio buffer:
      if (piano) {
       if (!(pianoSamples[midiNum] instanceof AudioBuffer)) return; // Still decoding: see buildAudio.
       source = new AudioBufferSourceNode(actx);
       source.buffer = pianoSamples[midiNum];
      }
      else if (timbre == "organ") {
        // An organ flue pipe's steady tone: the fundamental and its harmonics, fading upward.
        // They're what make an interval's beats audible: a major third's, for one, are between
        // the lower note's 5th harmonic and the upper's 4th, which a pure sine doesn't have.
        this.organWave ??= new PeriodicWave(actx, {
          real: new Float32Array(11), imag: Float32Array.of(0, 1, .6, .35, .25, .18, .12, .08, .06, .04, .03),
        });
        source = new OscillatorNode(actx, { frequency: 440 * (2 ** ((midiNum - 69) / 12)), periodicWave: this.organWave });
      }
      else
        source = new OscillatorNode(actx, {
          frequency: 440 * (2 ** ((midiNum - 69) / 12)),
          type: "sine",
        });

      source.detune.value = this.detuneOf(midiOffset);
      source.connect(envelope);
      envelope.connect(bus);

      if (this.tuning) {
        // when tuning, we "auto repeat" the note by recusive calls to noteOn
        let repeatMs = piano ? 2500:4000;
        this.repeater.run(repeatMs, () => noteOn(midiOffset));
        this.repeatButton.firstElementChild.animate([{ color: "black" }, { color: "white" }], animMs(repeatMs));
        // dampen the note just before it repeats
        this.damper.run(piano ? 2200:7500, () => envelope.gain.setTargetAtTime(0.0, now, 0.015));
      }
      else {
        if (!piano) {
          envelope.gain.setValueAtTime(0, now);
          envelope.gain.setTargetAtTime(1.0, now, timbre == "organ" ? 0.02 : 0.005);
          // A tuning fork fades, and is cut off once it's faded; a pipe speaks for as long as it's
          // held, or with the pedal down, until its key is tapped again (see the key press handler).
          if (timbre == "sine") {
            envelope.gain.setTargetAtTime(0.0, now + 1.0, 3.0);
            let noteSource = source;
            schedule(12000, () => {
              let currentNote = this.activeNotes.get(midiOffset);
              if (currentNote && currentNote.source === noteSource) {
                noteOff(midiOffset, true);
              }
            });
          }
        } else {
          envelope.gain.setTargetAtTime(1.0, now, 0.005);
        }
      }

      // Don't allow same note to sound more than once
      if(this.activeNotes.has(midiOffset))
        noteOff(midiOffset, true);
      // Trim activeNotes to current "voices" setting
      while(this.activeNotes.size > this.cell.stash["voices"] - 1) noteOff(this.activeNotes.keys().next().value, true);
      // ...and now sound the new Note
      let keyElm = this.keyboard.querySelector(`[data-sample="${midiOffset}"]`);
      if (keyElm) keyElm.classList.add("pressed");

      source.start(0);
      this.activeNotes.set(midiOffset, { midiOffset, envelope, source});
    };

    // piano key press handler (supports glissando)
    this.panel.listeners.push(listen(this.keyboard, "pointerdown", (e) => {
      let key = e.target.closest('[data-sample]');
      if (!key) return;
      e.stopPropagation();
      this.keyboard.setPointerCapture(e.pointerId);
      let midiOffset = key.dataset.sample;
      // With the pedal down, a steady tone (Organ, Tuning Fork) latches: a tap starts a note, and a
      // tap on a sounding one stops it, so an interval can be built a key at a time, with a mouse
      // too, and listened to as long as you like. Lifting the pedal stops them all.
      if (this.sustaining && this.cell.stash.timbre != "piano" && this.activeNotes.has(midiOffset))
        return noteOff(midiOffset, true); // and no glissando from here: the pointer isn't tracked
      this.pointerKeys.set(e.pointerId, midiOffset);
      noteOn(midiOffset);
    }));

    this.panel.listeners.push(listen(this.keyboard, "pointermove", (e) => {
      if (!this.pointerKeys.has(e.pointerId)) return;
      let target = document.elementFromPoint(e.clientX, e.clientY);
      let key = target ? target.closest('[data-sample]') : null;
      let currentMidiOffset = this.pointerKeys.get(e.pointerId);
      if (key) {
        let newMidiOffset = key.dataset.sample;
        if (newMidiOffset !== currentMidiOffset) {
          if (currentMidiOffset) noteOff(currentMidiOffset);
          this.pointerKeys.set(e.pointerId, newMidiOffset);
          noteOn(newMidiOffset);
        }
      } else {
        if (currentMidiOffset) {
          noteOff(currentMidiOffset);
          this.pointerKeys.set(e.pointerId, null);
        }
      }
    }));

    // Listen on the window, capturing: a key finger that's part of a pinch-zoom ends in a
    // pointerup that the pinch stops before it reaches the keyboard, and the key would stay down.
    this.panel.listeners.push(listen(window, ["pointerup", "pointercancel"], (e) => {
      if (!this.pointerKeys.has(e.pointerId)) return;
      let currentMidiOffset = this.pointerKeys.get(e.pointerId);
      if (currentMidiOffset) noteOff(currentMidiOffset);
      this.pointerKeys.delete(e.pointerId);
    }, { capture: true }));
  }

  showOptions(on) {
    // Open or close the settings strip that lies over the tops of the keys (see buildOptions). It
    // slides down from under the header and back up, quickly but visibly. It moves by a css
    // transform, which the browser can animate without laying out the page again. (An open
    // drop-down's list closes on any press outside it, including on the Settings button: see
    // Select.)
    // When closing, the strip is hidden at the end of the slide, but only if it's still closed
    // then: if it was reopened meanwhile, it stays visible. The end is found by a timer rather
    // than by waiting for the transition to end, because if the strip is closed before the opening
    // slide has moved it at all, there's nothing to animate and transitionend never fires.
    let strip = this.options;
    this.optionsOpen = on;
    this.optionsButton.firstElementChild.classList.toggle("Piano__button-active", on);
    if (on) {
      strip.style.visibility = "visible";
      this.syncOptions();
      animate(strip, null, { transform: "translateY(0)" }, "transform 180ms ease-out");
    } else {
      animate(strip, null, { transform: "translateY(-100%)" }, "transform 150ms ease-in");
      delayMs(animMs(150), () => { if (!this.optionsOpen) strip.style.visibility = "hidden"; });
    }
  }

  tuningChanged() {
    // The Pitch or Temperament has changed: notes sounding glide to their new pitches, so a held
    // interval can be heard in one temperament and then another, and the tuner measures against them.
    for (let note of this.activeNotes?.values() ?? [])
      note.source.detune.setTargetAtTime(this.detuneOf(note.midiOffset), note.source.context.currentTime, 0.03);
    this.syncTuner();
  }

  detuneOf(midiOffset) {
    // How far, in cents, to detune the sample (or the steady tone) played for key @midiOffset (see
    // buildKeyboard), given the Pitch (a4) and Temperament settings. @midiOffset is
    // "midiNum/centsOffset": the piano has only 4 samples per octave, not 12, so each sample
    // (midiNum) serves 3 keys, and centsOffset is how far to retune it to reach this key's
    // equal-tempered pitch. The temperament's offset is looked up for the key's own note (midiNum
    // moved by centsOffset), not for the sample's.
    let [midiNum, centsOffset] = midiOffset.split("/").map(Number);
    let key0 = (midiNum + centsOffset / 100) % 12; // the key's note, C being 0
    return centsOffset + this.cell.stash.a4 + this.temperaments[this.cell.stash.temperament][key0] - key0 * 100;
  }

  syncTuner() {
    // The tuner measures each note against its pitch as the piano plays it: A at the Pitch
    // setting, and every note offset from equal temperament as the Temperament setting says.
    let t = this.temperaments[this.cell.stash.temperament] ?? this.temperaments.Equal;
    this.yin?.setTuning(centsToHz(this.cell.stash.a4), t.slice(0, 12).map((c, k) => c - k * 100));
  }

  buildKeyboard() {
    // Dynamically generate a div for each key
    let keyHtml = "";
    let noteNames = ["c", "cs", "d", "ds", "e", "f", "fs", "g", "gs", "a", "as", "b"];
    // we have "real" samples only for c,ds,fs, and a...intermediate pitches
    // are obtained by interpolating cents. This table maps midi numbers in
    // 0-12 to closest midi number we have a real sample for (in 0-12, does not
    // include octaves) plus its cents offset from that sample.
    let midiTable = {
      0: [0, 0],
      1: [0, 100],
      2: [3, -100],
      3: [3, 0],
      4: [3, 100],
      5: [6, -100],
      6: [6, 0],
      7: [6, 100],
      8: [9, -100],
      9: [9, 0],
      10: [9, 100],
      11: [12, -100],
    };

    // Show standard harpsichord/fortepiano range f1 - f6
    for (let midi = 29; midi < 89; midi++) {
      //for (let midi = 31; midi < 89; midi++) {
      let midi0 = midi % 12;
      let octave = Math.floor(midi / 12) * 12;
      let noteName = noteNames[midi0];
      let clazz = noteName.includes("s") ? "Piano__key-black" : "Piano__key-white" + " " + noteName;
      let realMidiNumber = midiTable[midi0][0] + octave;
      let midiOffset = realMidiNumber + "/" + midiTable[midi0][1];
      // a C's name in scientific pitch notation (Spn: the octave number follows the letter, middle C is C4), shown on its key while tuning (see css)
      let cSpn = noteName == "c" ? "C" + (octave / 12 - 1) : "";
      keyHtml += `<div data-sample="${midiOffset}" data-midi=${"" + midi}${cSpn && ` data-c-spn="${cSpn}"`} class="${clazz}"></div>\n`;
    }
    // last high f taken from lower d2 + 200 cents
    keyHtml += `<div data-sample="87/200" data-midi="89" class="Piano__key-white f"></div>`;
    return keyHtml;
  }

  buildOptions() {
    // The settings: one strip of controls lying over the tops of the keys (see the css), its groups
    // side by side: Size, Pitch, Temperament, Timbre. Dragged by its background, it moves left and
    // right to bring a control into view; narrower than the Piano, it's centered.
    let strip = helm(`<div class="Piano__options">
        <div data-tag="size" class="Piano__group"></div>
        <div data-tag="pitch" class="Piano__group"></div>
        <div data-tag="temperament" class="Piano__group"></div>
        <div data-tag="timbre" class="Piano__group"></div>
        <div data-tag="fadeLeft" class="Piano__fade"></div>
        <div data-tag="fadeRight" class="Piano__fade Piano__fade-right"></div>
      </div>`);
    this.options.replace(strip);
    this.options = strip;
    let groups = dataIndex("tag", strip);
    let placeStrip = (left = strip.offsetLeft) => {
      let W = this.elm.clientWidth, room = W - strip.offsetWidth;
      left = room >= 0 ? room / 2 : clamp(left, room, 0);
      strip.style.left = left + "px";
      // Where the strip runs past the Piano's edges, fade its controls into its background at that
      // edge (see the css). The fade elements are positioned in the strip's own coordinates: of
      // the strip, the Piano shows the part from -left to -left + W, so that's where they go.
      Object.assign(groups.fadeLeft.style, { display: left < -.5 ? "block" : "none", left: -left + "px" });
      Object.assign(groups.fadeRight.style, { display: left > room + .5 ? "block" : "none", left: `calc(${W - left}px - 6em)` });
    };
    this.panel.listeners.push(listen(strip, "pointerdown", (e) => {
      if (e.target.closest("pod-slider, .Select__toggle, .Select__frame")) return; // they take their own
      e.taken = true;
      strip.setPointerCapture(e.pointerId);
      let left = strip.offsetLeft - e.clientX;
      let mv = listen(strip, "pointermove", (emv) => placeStrip(left + emv.clientX));
      listen(strip, "pointerup", () => unlisten(mv), { once: true });
    }));
    // A drop-down of @options (each [label, value]) for stash property @prop, under @label. Its
    // labels are translated only if @translatable says so. @return its Select.
    let dropDown = (group, label, options, prop, translatable = () => false, onSelect = null) => {
      let select = new Select(options.map(([l]) => l), null, this.panel, translatable);
      select.focusOnBuild = false;
      let box = helm(`<div class="Piano__select"><div class="Piano__label">${label}</div></div>`);
      box.append(select.elm);
      group.append(box);
      this.panel.listeners.push(listen(select.toggle, "SELECTED", (e) => {
        let value = options.find(([l]) => l == e.detail)?.[1];
        if (value === undefined) return;
        if (onSelect) onSelect(value);
        else this.cell.stash[prop] = value;
      }));
      select.show = () => select.set(options.find(([, v]) => v == this.cell.stash[prop])?.[0]);
      return select;
    };

    // Size: two sliders, for the Piano's width and for which keys it shows when they don't all
    // fit. Both count white keys from the lowest. (Black keys sit between white ones and take no
    // width of their own, so the keyboard is as wide as its white keys.)
    let whites = [...this.keyboard.querySelectorAll(".Piano__key-white")];
    let keyName = (i) => {
      let midi = Number(whites[i].dataset.midi);
      return noTranslate("C D EF G A B"[midi % 12] + (Math.floor(midi / 12) - 1));
    };
    let size = { width: 0, range: 0 };
    let sizeGroup = new SliderGroup(size, {
        width: { min: 7, max: whites.length, step: .1, col: 1,
          msg: (tag, value) => `Width: ${Math.round(value)} keys`,
        },
        range: { min: 0, max: 0, step: .1, col: 2,
          msg: (tag, value) => {
            let first = clamp(Math.round(value), 0, whites.length - 1);
            let last = clamp(Math.round(value + size.width), first + 1, whites.length) - 1;
            return `Keys: ${keyName(first)} – ${keyName(last)}`;
          },
        },
      },
      (e, tag, value) => {
        let w = this.keyboard.offsetWidth / whites.length;
        if (tag == "width") {
          // The panel grows about its middle, so the keys move by half the change to stay put
          let W = this.panel.panel.clientWidth, left = parseFloat(getComputedStyle(this.keyboard).left) || 0;
          this.panel.panel.style.width = pxToEm(value * w, this.panel.elm); // In em, so zooming scales it.
          this.placeKeyboard(left + (this.panel.panel.clientWidth - W) / 2);
          placeStrip();
        }
        else this.placeKeyboard(-value * w);
      }
    );
    groups.size.append(sizeGroup.elm);
    // Bring the sliders up to date with the Piano (see placeKeyboard): the width goes from an
    // octave of white keys to all of them (past the window's edges, if the user wants); the range
    // only moves when the keys are wider than the panel.
    this.syncSize = () => {
      let K = this.keyboard.offsetWidth, W = this.panel.panel.clientWidth, w = K / whites.length;
      if (!w) return; // Not laid out yet.
      Object.assign(sizeGroup.defs.range, { max: Math.max(0, (K - W) / w), disabled: K <= W });
      size.width = W / w;
      size.range = Math.max(0, -(parseFloat(getComputedStyle(this.keyboard).left) || 0) / w);
      sizeGroup.refresh();
    };

    // Pitch: a preset from the drop-down, fine-tuned by the A4 slider (cents from 440 Hz); off a
    // preset, the drop-down says Other.
    let presets = [[415, "Baroque"], [430.54, "Scientific"], [432, "Verdi's A"], [440, "Standard"],
      [442, "NY Phil."], [443, "Berlin Phil."], [465, "Chorton"]].map(([hz, name]) => [`A = ${hz} Hz, ${name}`, hz]);
    let presetOf = (cents) => presets.find(([, hz]) => Math.abs(centsToHz(cents) - hz) < .005);
    // The slider shows just the pitch; its floating message, while it's dragged, adds the cents from
    // 440 Hz (after "...": see SliderGroup.formatMsg). Hz and cents are units, never translated.
    let a4msg = (tag, cents) => {
      let hz = Math.floor(centsToHz(cents) * 100) / 100;
      cents = Math.round(cents);
      let inCents = cents == 0 ? "" : cents > 0 ? ` (440 Hz + ${cents} cents)` : ` (440 Hz - ${-cents} cents)`;
      return noTranslate(`A4 = ${hz} Hz`) + (inCents && "..." + noTranslate(inCents));
    };
    let a4Group = new SliderGroup(this.cell.stash,
      { a4: { slope: 0.2, min: -1200, max: 1200, step: 1, msg: a4msg } }, // a4: cents from 440 Hz
      () => { pitchSelect.show(); this.tuningChanged(); }
    );
    let pitchSelect = dropDown(groups.pitch, "Reference Pitch", [...presets, ["Other", null]], "a4", () => false, (hz) => {
      if (hz == null) return; // Other: the slider sets it
      this.cell.stash.a4 = hzToCents(hz);
      a4Group.refresh();
      this.tuningChanged();
    });
    pitchSelect.show = () => pitchSelect.set((presetOf(this.cell.stash.a4) ?? ["Other"])[0]);
    groups.pitch.append(a4Group.elm); // after the drop-down: choose a pitch, then fine-tune it

    // Temperament (its names are proper names, never translated)
    let temperSelect = dropDown(groups.temperament, "Temperament", [
      ["Equal", "Equal"], ["Pythagorean", "Pyth"], ["¼ Comma Meantone", "Meanquar"],
      ["¼ Comma Meantone, A♭", "MeanquarAb"], ["⅙ Comma Meantone", "Meansixth"],
      ["Werckmeister III", "Werck3"], ["Vallotti", "Vallotti"], ["Kirnberger III", "Kirnberger"],
      ["Young", "Young"], ["Lehman Bach", "Lehman"],
    ], "temperament", () => false, (key) => { this.cell.stash.temperament = key; this.tuningChanged(); });

    // Timbre, and how many notes sound at once
    let timbreSelect = dropDown(groups.timbre, "Timbre",
      [["Piano", "piano"], ["Organ", "organ"], ["Tuning Fork", "sine"]], "timbre", () => true);
    let voicesGroup = new SliderGroup(this.cell.stash,
      { voices: { slope: 0.5, min: 1, max: 16, step: 1, value: 1,
          msg: (tag, value) => value == 1 ? "Monophonic" : value + " Voices" } },
      () => {}
    );
    groups.timbre.append(voicesGroup.elm);

    // On opening, the controls show the settings as they are, and the strip finds its place
    this.syncOptions = () => {
      for (let select of [pitchSelect, temperSelect, timbreSelect]) select.show();
      a4Group.refresh();
      voicesGroup.refresh();
      this.syncSize();
      placeStrip();
    };
  }

  placeKeyboard(left = parseFloat(getComputedStyle(this.keyboard).left) || 0) {
    // Place the keys at @left (px), kept filling the panel, or centered in it
    // if they're narrower. Set in em, so a zoom (a font size change) keeps
    // them where they were relative to the panel.
    let W = this.panel.panel.clientWidth, K = this.keyboard.offsetWidth;
    left = K > W ? clamp(left, W - K, 0) : (W - K) / 2;
    this.keyboard.style.left = pxToEm(left, this.panel.elm);
    this.syncSize?.();
  }

  showKey(key) {
    // Center @key in the panel, if it's out of view
    let W = this.panel.panel.clientWidth, left = parseFloat(getComputedStyle(this.keyboard).left) || 0;
    let x = left + key.offsetLeft;
    if (x < 0 || x + key.offsetWidth > W) this.placeKeyboard(W / 2 - key.offsetLeft - key.offsetWidth / 2);
  }

  show() {
    // Force reflow to ensure DOM is laid out, then defer position calculation
    this.c4Elm.offsetWidth; // force reflow
    delay(4, () => {
      let panel = this.panel.panel;
      if (!panel.style.width.endsWith("em")) {
        // First showing: 95% of the window, but in em, so zooming scales it
        // like everything else (past the screen's edges, if the user wants);
        // and never too narrow for the header's buttons
        let em = parseFloat(getComputedStyle(this.panel.elm).fontSize);
        panel.style.width = Math.max(.95 * innerWidth / em, 28) + "em";
      }
      if (this.keyboard.style.left) this.placeKeyboard();
      else { // first showing: middle C in the middle
        let c4Center = this.c4Elm.offsetLeft + this.c4Elm.offsetWidth / 2;
        this.placeKeyboard(panel.clientWidth / 2 - c4Center);
      }
    });
  }
}

/**
class Volume
*/
class Volume extends Surface {
  constructor(panel) {
    super(panel, ScreenPanel);
    this.volumeSlider = new SliderGroup(panel.cell.stash,
    { volume: { min: 0, max: 1, step: 0.01, value: 1, msg: (tag, value) => `Volume: ${Math.round(value * 100)}%` } },
    (e, tag, value) => {
      _body_.dispatchEvent(new CustomEvent("VOLUME", { detail: value }));
    });
    this.surface.style.height = "4em" ;
    this.surface.style.width = "13em" ;
    this.volumeSlider.elm.style.width = "13em" ;
    this.surface.prepend(this.volumeSlider.elm);
    this.surfaceDragElm = this.volumeSlider.elm;
    delay(2, () => this.volumeSlider.refresh());
  }
}


/**
class Clock
   Simple 12-hour analog clock face with date complication   
*/
class Clock extends Surface {
  clockSchedule = new Schedule(0, () => this.refreshClock());

  constructor(panel) {
    super(panel, ScreenPanel);
  }

  destructor() {
    super.destructor();
    this.clockSchedule.cancel();
  }

  build() {
    // transform:translateZ(0) forces compositing...overcomes iOS rendering wierdness
    let clock = helm(`
      <svg data-tag="clock"
        style="position:relative;width:100%;height:100%;pointer-events:none;transform:translateZ(0);filter:drop-shadow(0 0.2em 0.5em #00000038)"
        viewBox="0 0 1200 1200">
        <defs>
          <path id="face" d="M 600,250 A 350,350 0 0 1 600 950 A 350,350 0 1 1 600,250"/>
          <radialGradient id="clockBezel" cx="40%" cy="35%" r="60%">
            <stop offset="0%" stop-color="#ddd"/>
            <stop offset="70%" stop-color="#bbb"/>
            <stop offset="100%" stop-color="#777"/>
          </radialGradient>
          <radialGradient id="clockDome" cx="38%" cy="32%" r="75%">
            <stop offset="0%"   stop-color="white" stop-opacity="0.55"/>
            <stop offset="50%"  stop-color="white" stop-opacity="0.06"/>
            <stop offset="70%"  stop-color="black" stop-opacity="0.02"/>
            <stop offset="100%" stop-color="black" stop-opacity="0.18"/>
          </radialGradient>
        </defs>
        // Circular outline of clock
        <circle data-tag="surfaceDragElm" cx="600" cy="600" r="480" fill="url(#clockBezel)"/>
        <circle cx="600" cy="600" r="450" fill="white"/>
        // Major ticks on outer face: every 5 seconds
        <circle pathLength="120" fill="none" stroke="currentColor" cx="600" cy="600" r="300"
          transform="rotate(-1.75,600,600) "stroke-width="20" stroke-dashArray="1 9"/>
        // clock face
        <text style="font-size:90px;font-family:Luminari">
          <textPath startOffset="0%" href="#face"><tspan  text-anchor="middle">XII</tspan></textPath>
          <textPath startOffset="8.33%" href="#face"><tspan  text-anchor="middle">I</tspan></textPath>
          <textPath startOffset="16.67%" href="#face"><tspan  text-anchor="middle">II</tspan></textPath>
          <textPath startOffset="25%" href="#face"><tspan  text-anchor="middle">III</tspan></textPath>
          <textPath startOffset="33.33%" href="#face"><tspan  text-anchor="middle">IIII</tspan></textPath>
          <textPath startOffset="41.67%" href="#face"><tspan  text-anchor="middle">V</tspan></textPath>
          <textPath startOffset="50%" href="#face"><tspan  text-anchor="middle">VI</tspan></textPath>
          <textPath startOffset="58.33%" href="#face"><tspan  text-anchor="middle">VII</tspan></textPath>
          <textPath startOffset="66.67%" href="#face"><tspan  text-anchor="middle">VIII</tspan></textPath>
          <textPath startOffset="75%" href="#face"><tspan  text-anchor="middle">IX</tspan></textPath>
          <textPath startOffset="83.33%" href="#face"><tspan  text-anchor="middle">X</tspan></textPath>
          <textPath startOffset="91.67%" href="#face"><tspan  text-anchor="middle">XI</tspan></textPath>
          <textPath startOffset="100%" href="#face"><tspan  text-anchor="middle">XII</tspan></textPath>
        </text>
        // clock logo
        <text x="510" y="500" style="font-size:45px;font-family:Liminari;font-style:italic;">PODIUM</text>
        // hands
        <path data-tag="hourHand" fill="black" id="hourHand" d="M585,640 L600,400 L615,640,Z"/>
        <path data-tag="minuteHand" fill="black" id="minuteHand" d="M590,640 L600,300 L610,640,Z"/>
        // hands axis
        <circle cx="600" cy="600" r="10" fill="white"/>      
        // date (dynamically assigned)
        <text x="600" y="730" text-anchor="middle" data-tag="date" style="font-size:65px;font-family:Liminari;font-style:italic;">1/1/2024</text>
        // dome overlay: curved glass effect
        <circle cx="600" cy="600" r="450" fill="url(#clockDome)" pointer-events="none"/>
      </svg>`);

    Object.assign(this, dataIndex("tag", clock));
    this.surface.prepend(clock);
    this.refreshClock();
  }

  refreshClock() {
    if (this.clockSchedule.cancelled) return;
    let date = new Date();
    let minutes = date.getMinutes();
    let hours = (date.getHours() % 12) + minutes / 60;
    this.hourHand.setAttribute("transform", `rotate(${hours * 30} 600 600)`);
    this.minuteHand.setAttribute("transform", `rotate(${minutes * 6} 600 600)`);
    this.date.textContent = date.toLocaleDateString(undefined,
      { weekday: "short", month: "short", day: "numeric", year: "numeric" });
    this.clockSchedule.run((60 - date.getSeconds()) * 1000);
  }

  show() {
    super.show();
    // A flung panel is only hidden, and its cell shows it again: restart the clock that hide()
    // stopped.
    if (this.clockSchedule.cancelled && this.hourHand) {
      this.clockSchedule.cancelled = false;
      this.refreshClock();
    }
  }

  hide() {
    this.clockSchedule.cancel();
    super.hide(); // run the Surface fly-to-cell + hide animation (don't just stop ticking)
  }
}

/**
class Stopwatch
   Animated Stopwatch with start/stop/lap/reset functionality.
*/

class Stopwatch extends Surface {
  started = false;
  running = false;
  timeBasis = 0;
  stopTimeBasis = 0;
  splits = []; // the split times, in tenths of a second, oldest first

  constructor(panel) {
    super(panel, ScreenPanel);
    // The hands run on the svg's own clock, which can drift from the true time: a browser may
    // stop it while the window is hidden, and catch it up by too much when it's shown again. So
    // while the watch runs, check it each second against the time the watch has run (see start),
    // and set it if it's off by more than a twentieth of a second.
    this.syncer = setInterval(() => {
      if (!this.running || document.hidden) return;
      let t = this.beginTime + (performance.now() - this.timeBasis) / 1000;
      if (Math.abs(this.watch.getCurrentTime() - t) > .05) this.watch.setCurrentTime(t);
    }, 1000);
  }

  destructor() {
    clearInterval(this.syncer);
    unlisten(...(this.areaListeners ?? []));
    this.stop();
  }

  build() {
    let tspan = (text, turn) => {
      // For drawing text on clock face:
      // return string for tspan with given text placed in circle
      // of radius 300, centered at 600,600. Incldes an x offset
      // -55 and y offset 40, emperically determined.
      let x = 300 * Math.sin(2 * Math.PI * turn) + 600 - 55;
      let y = 300 * Math.cos(2 * Math.PI * turn) + 600 + 40;
      return `<tspan x="${x}" y="${y}" font-size="100px" fill="black">${text}</tspan>`;
    };

    let watch = helm(`
       <svg data-tag="watch"
           style="position:relative;width:100%;height:100%;transform:translateZ(0);filter:drop-shadow(0 0.2em 0.5em #00000038)"
           viewBox="0 0 1200 1200">
          <defs>
            <path id="hourPointer" d="M585,640 L600,210 L615,640,Z"/>
            <path id="minutePointer" d="M590,640 L600,210 L610,640,Z"/>
            <path id="secondPointer" d="M590,640 L600,390 L610,640,Z"/>
            <circle id="outerFace" pathLength="600" fill="none" stroke="black" cx="600" cy="600" r="400"/>
            <circle id="innerFace"  pathLength="600" fill="none" stroke="black" cx="600" cy="600" r="200"/>
            <radialGradient id="casingGradient" cx="40%" cy="35%" r="60%">
              <stop offset="0%"   stop-color="#ddd"/>
              <stop offset="70%"  stop-color="#bbb"/>
              <stop offset="100%" stop-color="#777"/>
            </radialGradient>
            <radialGradient id="watchDome" cx="38%" cy="32%" r="75%">
              <stop offset="0%"   stop-color="white" stop-opacity="0.55"/>
              <stop offset="50%"  stop-color="white" stop-opacity="0.06"/>
              <stop offset="70%"  stop-color="black" stop-opacity="0.02"/>
              <stop offset="100%" stop-color="black" stop-opacity="0.18"/>
            </radialGradient>
            <linearGradient id="stemGradient" >
              <stop offset="0" stop-color="darkgrey" />
              <stop offset="1" stop-color="grey" />
            </linearGradient>
            <linearGradient id="crownGradient" spreadMethod="repeat" x1="0" x2="0.05">
              <stop offset="0" stop-color="darkgrey" />
              <stop offset="1" stop-color="grey" />
              <stop offset="100%" stop-color="Grey" />
            </linearGradient>
          </defs>

          // Crown
          <rect x="550" y="80" width="100" height="100" rx="40" fill="url('#stemGradient')"/>
          <rect data-tag="crownPusher" x="475" y="0" rx="20" width="250" height="100" fill="url('#crownGradient')"/>
          // Split
          <rect data-tag="splitPusher" x="550" y="60" rx="20" width="100" height="140" transform="rotate(45,600,600)"
                fill="url('#stemGradient')"/>
          // Reset
          <rect data-tag="resetPusher" x="550" y="60" rx="20" width="100" height="140" transform="rotate(-45,600,600)"
                fill="url('#stemGradient')"/>
          // Circular outline of watch
          <circle data-tag = "surfaceDragElm" cx="600" cy="600" r="480" fill="url('#casingGradient')"/>
          <circle cx="600" cy="600" r="450" fill="white"/>
          // Major ticks on outer face: every 5 seconds
          <use href="#outerFace" stroke-width="20" stroke-dashArray="1 9"/>
          // Minor ticks on outer face: every second
          <use href="#outerFace" stroke-width="80" stroke-dashArray="1 49"/>
          // Ticks on inner face: every 1/10th of a second.
          <use href="#innerFace" stroke-width="20" stroke-dashArray="2 58"/>
          // Text for out face: every 15 seconds
          <text x="0" y="0" font-size=100px>
                ${tspan("60", 0.5)}
                ${tspan("15", 0.25)}
                ${tspan("30", 40)}
                ${tspan("45", 0.75)}
         </text>
         // hands
         <use href="#hourPointer" fill="black">
           <animateTransform data-tag="hourPointerRotation" begin="indefinite" attributeName="transform"
            from="0 600 600" to="360 600 600" repeatCount="indefinite" type="rotate" dur="3600s" /> 
         </use>
         <use href="#minutePointer" fill="#BA0021">
           <animateTransform data-tag="minutePointerRotation" attributeName="transform"
           from="0 600 600" to="360 600 600" begin="indefinite" repeatCount="indefinite" type="rotate" dur="60s" />
         </use>
         <use  href="#secondPointer" fill="#ccc" tag="hand">
           <animateTransform data-tag="secondPointerRotation" attributeName="transform" 
           from="0 600 600" to="360 600 600" begin="indefinite" repeatCount="indefinite" type="rotate" dur="1s" /> 
         </use> 
         // Pointer axis
         <circle cx="600" cy="600" r="10" fill="black"/>      
         // Invisible Paths for start/stop, split event handlers
         <rect data-tag="resetArea" x="100" y="75" width="300" height="300" fill="#0000"/>
         <rect data-tag="crownArea" x="450" y="0" width="300" height="300" fill="#0000"/>
         <rect data-tag="splitArea" x="800" y="75" width="300" height="300" fill="#0000"/>
        // logo
        <text x="510" y="500" style="font-size:45px;font-family:Liminari;font-style:italic;">PODIUM</text>
        // dome overlay: curved glass effect
        <circle cx="600" cy="600" r="450" fill="url(#watchDome)" pointer-events="none"/>
       </svg>`);
    this.surface.prepend(watch);
    Object.assign(this, dataIndex("tag", watch));
    // A reset builds the watch anew: drop the old watch's listeners, rather than let them pile up
    // in the panel's, holding on to the old svg, until the panel closes.
    unlisten(...(this.areaListeners ?? []));
    this.areaListeners = [
       listen(this.resetArea, ["pointerdown"], () => this.reset()),
       listen(this.crownArea, ["pointerdown"], () => (this.running ? this.stop() : this.start())),
       listen(this.splitArea, ["pointerdown"], () => this.split())];
  }

  animatePusher(pusher) {
    let y = pusher.getAttribute("y");
    pusher.setAttribute("y", `${parseInt(y) + 25}`);
    schedule(500, () => pusher.setAttribute("y", y));
  }

  reset() {
    clearChildren(this.surface);
    this.panel.splits.textContent = "";
    this.build();
    this.started = false;
    this.running = false;
    this.stopTimeBasis = 0;
    this.splits = [];
    this.panel.cell.stash.state = "Start"; // Reset, it's stopped: its button offers Start.
    this.panel.optionsGroup.refresh();
    this.animatePusher(this.resetPusher);
  }

  split() {
    if (!this.watch) return; // not built yet: see start()
    this.animatePusher(this.splitPusher);
    this.splits.push(this.started ? Math.floor((performance.now() - this.timeBasis) / 100) : 0);
    // List them newest first, as h:mm:ss.t, truncated as a stopwatch's time is, each after its
    // split number in grey: no punctuation, which the time has plenty of. Every line is the same
    // length, so the centered list stays in columns: the split numbers are padded to the widest,
    // and the list is rebuilt when that grows. It's all digits made here, so safe as html.
    let two = (n) => String(n).padStart(2, "0"), w = String(this.splits.length).length;
    this.panel.splits.innerHTML = this.splits.map((t, i) =>
      `<span class="Stopwatch__splitNumber">${String(i + 1).padStart(w)}</span>  ` +
      `${Math.floor(t / 36000)}:${two(Math.floor(t / 600) % 60)}:${two(Math.floor(t / 10) % 60)}.${t % 10}`
    ).reverse().join("\n");
  }

  start() {
    // The watch svg builds a couple of frames after the Stopwatch is constructed
    // (Surface's constructor defers build()), and the panel's buttons can be tapped
    // before that: ignore them until then.
    if (!this.watch) return;
    this.animatePusher(this.crownPusher);
    let now = performance.now();
    if (this.started == false) {
      this.timeBasis = now;
      this.stopTimeBasis = now;
      this.hourPointerRotation.beginElement();
      this.minutePointerRotation.beginElement();
      this.secondPointerRotation.beginElement();
      this.beginTime = this.watch.getCurrentTime(); // the svg clock's time when the hands began
      this.started = true;
    }
    // Increase timeBasis by stopTimeBasis
    this.timeBasis += now - this.stopTimeBasis;
    this.watch.unpauseAnimations();
    this.running = true;
    this.panel.cell.stash.state = "Stop";
    this.panel.optionsGroup.refresh();
  }

  stop() {
    if (!this.watch) return; // not built yet: see start()
    this.animatePusher(this.crownPusher);
    this.stopTimeBasis = performance.now();
    this.running = false;
    this.panel.cell.stash.state = "Start";
    this.panel.optionsGroup.refresh();
    this.watch.pauseAnimations();
  }
}



/**
class Metronome
  Implements a graphic metronome with options to display as a conductor's hand+baton showing a
  given beat pattern.
*/
class Metronome extends Surface {
  // svg definition of a baton held in a conductor's hand
conductor = `<defs>
  <g transform="scale(3.5 3.5) translate(-25 -25)" id="marker" fill="#eb9" stroke="#aaa" strokeWidth="0.2px" strokeLinecap="butt" strokeLinejoin="miter" strokeOpacity="1"> <path d="M 25.5,20.4 c 0.3,1.1 1.0,2.1 1.7,3.0 m -0.3,-0.4 z m -1.0,-2.4 z m -1.0,-0.6 c 0.1,0.0 1.2,0.3 0.6,0.1 m 2.1,2.9 c 0.9,0.4 1.7,-0.2 2.4,-0.6 m -1.4,2.4 c 1.1,-1.7 3.0,-3.0 5.1,-2.6 m -7.1,1.7 c -1.6,0.5 -3.1,1.0 -4.7,1.5 -1.8,-2.5 4.1,-3.7 4.6,-1.8 l 0.1,0.2 z m 7.1,-1.4 c -0.3,1.1 -0.6,2.3 -0.9,3.4 M 10.1,18.5 9.4,18.8 8.8,19.1 m 12.3,6.5 c -1.1,2.7 -3.4,3.4 -5.9,4.0 m 12.6,1.2 c -2.5,0.4 -3.9,2.8 -5.2,4.7 m 6.9,-5.3 c -1.7,-1.9 1.2,-6.0 -2.4,-6.3 m -6.2,-4.8 c 0.3,2.4 3.4,3.6 4.5,1.3 l -0.2,-0.5 m -4.8,0.7 c -1.1,3.2 -6.0,0.3 -6.0,0.2 0.3,0.6 0.6,1.2 1.0,1.8 M 27.7,21.3 c 0.4,-0.5 1.2,-1.0 1.7,-0.3 m -7.4,-1.5 c 0.6,-0.1 1.1,-0.3 1.7,-0.4 m -2.2,0.1 c 0.5,-0.6 1.3,-1.0 2.1,-1.0 m -5.9,0.2 c -1.7,0.0 -0.6,2.5 0.3,0.7 l 0.3,0.0 0.7,0.0 m 2.0,0.2 c -1.7,-2.7 -6.0,-5.2 -8.0,-1.7 -0.1,1.4 -0.5,5.7 -1.7,2.2 -1.2,-1.8 0.1,-7.4 -3.6,-5.4 -1.9,3.9 1.7,7.9 1.2,11.9 0.5,5.4 3.9,10.2 3.6,15.8 -0.5,2.9 2.2,6.0 4.5,3.0 3.2,-1.9 7.6,-0.9 10.1,-4.0 3.7,-2.1 7.8,-4.9 8.2,-9.5 0.8,-3.6 -2.9,-6.0 -0.7,-9.5 m -16.3,-5.4 c 1.4,-3.3 6.2,-1.8 6.2,1.6 1.2,2.0 1.1,3.9 -1.6,3.5 -1.6,-1.6 -3.0,-3.5 -4.6,-5.1 z m 7.0,1.3 c 0.2,-4.7 6.6,-3.0 5.9,0.9 0.5,2.3 0.7,7.1 -3.0,5.2 -2.2,-1.2 -2.5,-3.8 -2.9,-6.0 "/>
   <!-- wand -->
   <path stroke="#fff" stroke-width=".2px" fill="#333" d="M 93.2,5.7 C 69.4,11.7 45.5,17.7 21.8,23.8 c 0.0,2.6 3.0,0.5 4.4,0.4 C 48.6,18.2 71.0,12.3 93.4,6.3 93.4,6.1 93.3,5.9 93.2,5.7 Z" />
   <!-- overlay index finger so it appears on top of the wand-->
   <path d="M 25.3,18.0 c 0.2,-4.7 6.6,-3.0 5.9,0.9 0.5,2.3 0.7,7.1 -3.0,5.2 -2.2,-1.2 -2.5,-3.8 -2.9,-6.0"/> 
   <!-- add index fingernail -->
    <path  d="M 27.75, 22 Q 29 21 31 22 M 27.75, 22 Q 28.5 25 31 22 "/>
  </g>
</defs>`;


  // List of objects with svg path definitions that defines the Metronome graphic and the paths used to
  // animate the conductor according to several beat patterns.
  beatPatterns = [
    {
      name: "metronome",
      background: `
       <g transform="translate(0 -10)">
       <path  style="display:inline;fill:#966f33;stroke:#000000;stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;"
         d="m 361,814 32,-131 225,0 35,131 z"/>
       <path style="display:inline;fill:#966f33;stroke:#000000;stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;"
         d="m 467,375 0,-7 39,-18 42,17 0,8 z"/>
       <path style="display:inline;fill:#000000;stroke:#000000;stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;"
         d="m 393,682 74,-306 81,0 69,306 z" />
       <path style="display:inline;fill:#c0c0c0;stroke:#000000;stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;"
         d="m 492,684 32,0 0,-276 -32,0 c 0,0 -1,276 0,276 z"/>
       <path style="display:inline;fill:#000000;stroke:#000000;stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;"
         d="m 388,814 30,0 -5,16 -21,0 z" />
       <path style="fill:none;stroke:#808080;stroke-width:20;stroke-linecap:round;stroke-dasharray:2,20;stroke-dashoffset:0;"
         d="M 510,659 507,426"/>
       <path  style="display:inline;fill:#000000;stroke:#000000;stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;"
         d="m 592,814 3,15 22,0 4,-15 z"/>
      </g>`,
      // The metronome pattern alone defines a markerCenter, used as the center of rotation of the marker (i.e. its pendulum).
      // The values are the center of the circle in the following marker.
      markerCenter: "508 674",
      marker: `<defs><g id="marker">
         <path style="display:inline;fill:#909090;stroke:#808080;stroke-width:15;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:none;"
            d="m 508,719 0,-325"/>
         <path style="display:inline;fill:#808080;stroke:#404040;stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;"
           d="m 485,465 44,0 -7,25 -31,0 z"/>
         <circle style="display:inline;fill:#966f33ff;" cx="508" cy="674" r="30.0" />
         <circle fill="#c0c0c0" cx="508" cy="674" r="14" />
         </g></defs>`,
      paths: [""],
      ticks: [600],
    },
    {
      name: "one",
      background: "",
      marker: this.conductor,
      paths: ["m 507,600 c 7,-38 11,-81 0,-119 -11,38 -6,83 -1,120"],
      ticks: [600],
    },
    {
      name: "two",
      background: "",
      marker: this.conductor,
      paths: ["m 381,601 c 53,-2 91,-126 123,-266 7,140 68,326 -58,325", "m 406,660 c -65,-7 -83,-42 -112,-81 20,28 33,23 47,22"],
      ticks: [900, 600],
    },
    {
      name: "three",
      background: "",
      marker: this.conductor,
      paths: ["m 342,582 c 94,5 116,-142 164,-234 l 4,351", "m 510,698 c -37,-65 -155,-31 -177,-81", "m 333,617 c -13,-17 -22,-34 -31,-51 7,11 22,16 40,16"],
      ticks: [900, 600, 600],
    },
    {
      name: "four",
      background: "",
      marker: this.conductor,
      paths: ["m 376,604 c 84,-4 100,-149 131,-265 l -1,354", "m 506,693 c 6,-105 158,33 152,-17", "M 658,677 C 607,487 427,750 354,643", "m 354,643 c -15,-12 -25,-36 -36,-57 18,10 37,19 58,18"],
      ticks: [900, 600, 800, 600],
    },
    {
      name: "five",
      background: "",
      marker: this.conductor,
      paths: ["m 320,588 c 12,19 33,18 53,16 135,-11 97,-212 134,-263 l 0,344", "m 507,685 c 26,-50 69,-18 73,0", "m 580,685 c 19,-42 54,-30 74,-2", "M 654,683 C 632,495 424,743 361,640", "M 361,640 C 332,608 350,629 320,588"],
      ticks: [900, 600, 600, 800, 600],
    },
    {
      name: "six",
      background: "",
      marker: this.conductor,
      paths: ["m 267,582 c 14,6 28,14 42,2 134,-68 194,-206 197,-261 l -3,318", "m 503,671 c 17,-35 53,-45 80,-1", "m 584,670 c 22,-45 37,-45 78,5", "M 662,675 C 737,527 483,534 442,663", "M 442,663 C 388,619 335,626 303,665", "m 303,665 c 15,-30 -1,-38 -35,-83"],
      ticks: [900, 600, 600, 800, 600, 600],
    },
  ];

  accent1 = 1; // accents;
  accent2 = 0;
  tempo = 90;
  delta = 0.5; // Schedule-ahead
  gain = 1;
  latency = 0; // ms; positive = audio later, negative = earlier (Bluetooth compensation)
  mute = false;
  ticker = new Schedule();
  tickCount = 0;
  tickTime = 0;
  beatPattern = null;
  beatPatternIndex = 0;
  motionPaths = [];
  pathTransforms = [];
  animationDur = 0;
  secondsPerTick = 1;

  constructor(panel) {
    super(panel, ScreenPanel);
    this.beatPattern = this.beatPatterns[0];
    this.volumeStash = _menu_.rings.more.cells.volume.stash;
    [this.actx, this.bus] = Actx.get();
    this.oscillator = null;
    this.gainNode = new GainNode(this.actx);
    this.gainNode.connect(this.bus);
  }

  destructor() {
    if(this.oscillator) {
      this.oscillator.stop();
      this.oscillator.disconnect();
    }
    this.gainNode.disconnect();
    this.ticker.cancel();
  }

  build() {
    this.pendulumDur = null;
    this.motionPaths.forEach((motionPath) => motionPath.endElement());
    Object.values(this.pathTransforms).forEach((pathTransform) => pathTransform.endElement());
    clearChildren(this.surface);
    let beatPattern = this.beatPattern || this.beatPatterns[0];
    // Outermost svg tag. Transforms at this level effect entire surface. Note: the svg transform tag doesn't
    // work on ios devices, so we use the css style version instead
    let svg = `<svg style="width:100%;height:100%;transform:scale(1.75, 1.75);position:relative;pointer-events:none;" viewBox="0 0 1024 1024">`;
    // Display the background
    svg += beatPattern.background;
    // pause indicator at top of metronome: the fermata, only while stopped (see play). The stash's
    // state is the Play button's label, so "Pause" means playing.
    let fermata = this.panel.cell.stash.state == "Pause" ? "" : "\ue4c0";
    svg += `<text data-tag="pause" width="4em" style="font-family:Brava;font-size:100px;fill:var(--body-color);" x="505" y="280" text-anchor="middle">${fermata}</text>`;
    // bpm (beats/minute) readout on bottom of metronome
    svg += `<text data-tag="bpm" width="4em" style="font-family:Brava;font-size:60px;fill:var(--body-color);" x="505" y="780" text-anchor="middle">${Math.round(this.tempo)}</text>`;
    // Define the "marker", i.e.  the object to animate along the conducting paths
    svg += beatPattern.marker;
    // Stroke the conducting paths
    beatPattern.paths.forEach((path, i) => (svg += `<path data-trace="${i}" style="fill:none;stroke:#88f8;stroke-width:4" d="${path}"/>`));
    // Define each path within <svg><use>  ...</use></svg>
    svg += `<svg><use href="#marker">`;
    // The metronome pattern has a specific center of rotation:
    let cxy = beatPattern.markerCenter ? beatPattern.markerCenter : "";
    if (beatPattern.name == "metronome") {
      // Single continuous oscillation with spline easing; beginElementAt() re-syncs to audio each beat
      svg += `
          <animateMotion data-path="0" calcMode="paced" fill="freeze" path="" dur="0" />
          <animateTransform data-transform="pendulum"
            begin="indefinite"
            calcMode="spline" keyTimes="0;0.5;1" keySplines="0.45 0 0.55 1; 0.45 0 0.55 1"
            fill="freeze" attributeName="transform" type="rotate"
            values="-45 ${cxy}; 45 ${cxy}; -45 ${cxy}"
            repeatCount="indefinite" dur="2" />`;

    } else {
      beatPattern.paths.forEach((path, index) => {
        svg += `
          <animateMotion
            data-path="${index}"
            calcMode="paced"
            fill="freeze"
            path="${path}" dur="0" />
          <animateTransform
            data-transform="${index}"
            calcMode="paced"
            fill="freeze"
            attributeName="transform"
            type="rotate" from="15 ${cxy}" to="-15 ${cxy}" dur=".1" />`;
      });
    }
    svg += "</use></svg>";
    let svgElm = helm(svg);
    Object.assign(this, dataIndex("tag", svgElm));
    this.surfaceDragElm = svgElm;
    this.surface.prepend(svgElm);
    this.motionPaths = Object.values(dataIndex("path", svgElm));
    // Metronome uses string key ("pendulum"), conductor uses numeric indices
    let transforms = dataIndex("transform", svgElm);
    this.pathTransforms = beatPattern.name == "metronome" ? transforms : Object.values(transforms);
    this.tracePaths = [...svgElm.querySelectorAll("[data-trace]")];
    if (this.traceVisible === false) this.tracePaths.forEach(p => p.style.stroke = "none");
  }

  play(bool) {
    this.ticker.cancel();
    // this.pause is the fermata at the top of the metronome's face, shown while it's stopped as
    // a sign that it's holding, and cleared while it plays. It's part of the svg that build()
    // creates once the beat pattern is known, a moment after the panel opens. The panel's Play
    // button can be tapped before that, so there may be no fermata yet to set: build() then
    // draws it as the stash's state says.
    if (this.pause) this.pause.textContent = bool ? "" : "\ue4c0";
    this.playGen = (this.playGen | 0) + 1;
    if (bool) {
      this.pathTransforms?.["pendulum"]?.endElement();
      this.pendulumDur = null;
      this.tickTime = this.actx.currentTime + 0.05;
      this.secondsPerTick = 60 / this.tempo;
      this.tick();
      this.ticker.run(60000 / this.tempo, () => {
        this.tickTime = this.actx.currentTime + 0.05;
        this.tick();
        this.ticker.run(60000 / this.tempo);
        this.bpm.textContent = Math.floor(this.tempo);
      });
    } else {
      this.pathTransforms?.["pendulum"]?.endElement();
      this.gainNode.gain.cancelScheduledValues(this.actx.currentTime);
      this.gainNode.gain.setValueAtTime(0.0001, this.actx.currentTime);
    }
  }


  showTrace(bool) {
    this.traceVisible = bool;
    this.tracePaths?.forEach(p => p.style.stroke = bool ? "#88f8" : "none");
  }

  setMute(bool) {
    this.mute = bool;
  }


  setPattern(name) {
    // Switch to the named beatPattern.
    this.beatPattern = this.beatPatterns.find((pattern) => pattern.name == name) || this.beatPatterns[0];
    this.build();
    // Set the gui button to indicate the *next* available beat pattern
    this.panel.cell.stash.pattern = this.beatPattern.name;
    this.panel.mediaGroup.refresh();
    // Trigger tick to re-adjust for current tempo:
    this.animDur = 0;
  }

  tick() {
    let tickCount = this.tickCount++;
    if (this.gain == 0) return;
    let tickPattern = this.beatPattern.ticks;
    let time = this.tickTime;

    time += 0.16 + (this.latency / 1000); // compensates for audio device latency
    this.tock(tickPattern[tickCount % tickPattern.length], time) ; // sound the tick
    // Schedule visual animation to fire at tickTime; gen guard drops stale callbacks after play(false)
    let gen = this.playGen;
    schedule((this.tickTime - this.actx.currentTime) * 1000, () => {
      if (this.playGen != gen) return;
      if (this.secondsPerTick != this.animDur) {
        // tempo has changed, so adjust all
        this.animDur = this.secondsPerTick;
        this.motionPaths.forEach((path) => path.setAttribute("dur", this.animDur));
        this.tickCount = 0;
      }
      if (this.beatPattern.name == "metronome") {
        let dur = 2 * this.secondsPerTick;
        if (dur != this.pendulumDur) {
          // RESTART path — taken after play() (which tempo/latency changes route
          // through) resets pendulumDur to null. iOS WebKit FREEZES a
          // repeatCount="indefinite" <animateTransform> that is re-triggered in
          // place (setAttribute("dur")+beginElement leaves it stuck: the tick keeps
          // sounding but the pendulum stops). Swapping in a fresh clone restarts it
          // reliably — the same thing switching beat patterns (a full rebuild) does,
          // which is why that "cures" it. Conductor patterns use one-shot per-beat
          // animations and never hit this.
          this.pendulumDur = dur;
          let old = this.pathTransforms["pendulum"];
          let fresh = old.cloneNode(true);
          fresh.setAttribute("dur", dur);
          old.replaceWith(fresh);
          this.pathTransforms["pendulum"] = fresh;
          fresh.beginElement();
        } else {
          this.pathTransforms["pendulum"].beginElementAt((this.tickCount & 0x01) ? -this.secondsPerTick : 0);
        }
        return;
      }
      let beatNumber = this.tickCount % this.beatPattern.paths.length;
      this.motionPaths[beatNumber].beginElement();
      this.pathTransforms[beatNumber].beginElement();
    });
  }

  tock(freq, time) {
    // Implements the "talking" (== tocking, get it?) part of the tick
    if(this.mute) return ;
    this.oscillator = new OscillatorNode(this.actx, { frequency: freq });
    // Note: gain value must not be 0
    this.gainNode.gain.exponentialRampToValueAtTime(Math.max(this.volumeStash.volume, 0.0000001), time + 0.001);
    this.gainNode.gain.exponentialRampToValueAtTime(0.001, time + 0.02);
    this.oscillator.connect(this.gainNode);
    this.oscillator.start(time);
    this.oscillator.stop(time + 0.03);
  }

  onSurfaceEvent(type) {
    let stash = this.panel.cell.stash ;
    if (type == "press") 
      this.panel.mediaGroup.fire(stash.state) ;
    else if (type == "click") {
      let now = performance.now();
      if(stash.state == "Pause")  this.play(false) ;
      let prevClick = this.prevClick || now -1;
      let dur = now - prevClick ;
      let tempo = 1 / (dur / 60000);
      tempo = clamp(tempo, 20, 220) ;
      this.panel.cell.stash.tempo = Math.round(tempo);
      // this.bpm is part of the svg that build() creates a moment after the panel opens.
      if (this.bpm) this.bpm.textContent = Math.round(tempo);
      this.panel.tempoGroup.refresh();
      this.tempo = tempo;
      this.tock(1200,this.actx.currentTime) ;
      // if not paused (stash.state == "Run" when paused, strange I know, but it represents
      //  state were going to, not state we're in)...then restart the metronome
      if(stash.state == "Pause") this.panel.adjuster.run(dur * 1.5) ;
      this.prevClick = now;
    }
  }
}



/**
class Clip and class Recorder

  Class Recorder is used by class Review to provide the functionality
  of continuously recorded audio and video, up to a given duration
  (the "period"), in order to provide an "instant replay"
  functionality.  Whenever 2*period ms of data has been recorded, the
  data is effectively pruned down to "period" ms. Whenever Recorder.stop()
  is called, the recorded data is returned as a blob.

  This is accomplished with the help of class Clip, that functions to
  record a "clip" of media, with max length 2*period ms. When this
  limit is reached, the data is simply discarded, and recording starts
  again. However, if "stop" is called before that limit is reached,
  recording stops, and the data is returned (as the resolution of a
  promise).

  Class Recorder creates 2 Clips, then "cycles" every "period ms".
  The first Clip starts recording immediately, while the second one
  starts recording at the next cycle, "period ms" later.  This ensures
  that, after the first Clip has recorded "period ms", there will
  always be at least one Clip that has a full "period ms" of
  data. Class Recorder's stop() method will return that data.  Neither
  of the 2 Clip instances will ever have more that 2*period ms of
  data, regardless of how many cycles are recorded.

  To illustrate, if the period is, say, 4 seconds, then:

  cycle:  0     1     2     3     4     5     6    ...
  clip1:  0123  4567  0123  4567  0123  4567  0123  ...
  clip2:        0123  4567  0123  4567  0123  4567  ...

  at cycle 0, clip1.record()
  at cycle 1, clip2.record()
  at cycle 2, clip1.stop(), clip1.record()
  at cycle 3, clip2.stop(), clip2.record()
  at cycle 4, clip2.stop(), clip1.record()
   ...

  So at any time after the start of cycle 1, one of the 
  clips will always have the last 4 seconds of data.
**/

  class Clip {
    resolve = null;    

    constructor() {}

    destructor() {
      unlisten(this.listener);
      if(this.recorder && this.recorder.state != "inactive") this.recorder.stop();
      this.resolve?.(null);
      this.resolve = null;
    }
 
    record(mediaStream) {
      unlisten(this.listener);
      if(this.recorder && this.recorder.state != "inactive") this.recorder.stop();
      // Let the browser choose the mimeType (i.e. webm vs mp4), but cap the video bitrate:
      // its default (~2.5 Mbps) runs ~20 MB/min, and the Recorder holds up to 3x its period
      // (two staggered Clips), so 10 minutes would need ~600 MB. 1 Mbps is plenty to
      // review playing at camera resolution, and keeps 10 minutes to ~240 MB.
      this.recorder = new MediaRecorder(mediaStream, { videoBitsPerSecond: 1_000_000 });
      this.recorder.start();
      this.listener = listen(this.recorder, "dataavailable", (e) => {
         if(this.resolve) 
           this.resolve(new Blob([e.data], { type: this.recorder.mimeType}));
      });
    }

    async stop() {
      if(!this.recorder || this.recorder.state == "inactive") return null;
      // Stopping capture must not depend on animation frames (hidden tabs suspend them).
      return new Promise(resolve => {
        this.resolve = resolve;
        this.recorder.stop();
      });
    }
  }


/**
class Recorder
  ...see class Clip above
**/

class Recorder {

  cycle = 0;
  recording = false;
  userPaused = false;
  paused = false;
  visibilityListener = null;
  clip1 = new Clip();
  clip2 = new Clip();

  constructor() {}

  record(mediaStream, period, scrubber) {
    this.destructor();
    this.recording = true;
    this.userPaused = this.paused = false;
    this.cycle = 0;
    this.period = period;
    this.start = performance.now();
    this.cycler = new Schedule(period, () => {
      if(++this.cycle & 1) this.clip2.record(mediaStream);
      else this.clip1.record(mediaStream);
      this.cycler.run();
    });

    this.progress = new Schedule(1000, () => {
      // p: the length of what's kept, between period and 2*period (see above). The scrubber
      // spans only its last period, s.t. what can be replayed is exactly "the last period"
      // (as the Replay option says), not the extra that the cycling happens to keep.
      let p = this.cycler.elapsed() + ((this.cycle == 0? 0: this.period));
      scrubber.progress("time", p, Math.max(0, p - this.period), p);
      this.progress.run();
    });

    this.clip1.record(mediaStream);
    this.cycler.run();
    this.progress.run();
    this.visibilityListener = listen(document, "visibilitychange", () => this.syncPause());
    this.syncPause(); // setup may have completed after the tab became hidden
  }

  stopSchedules() {
    for(let task of [this.cycler, this.progress]) {
      task?.cancel();
      if(task) cancelAnimationFrame(task.af);
    }
  }

  destructor() {
    this.recording = false;
    unlisten(this.visibilityListener);
    this.visibilityListener = null;
    this.stopSchedules();
    if(this.clip1) this.clip1.destructor();
    if(this.clip2) this.clip2.destructor();
  };

  pause() {
    this.userPaused = true;
    this.syncPause();
  }

  resume() {
    this.userPaused = false;
    this.syncPause();
  }

  syncPause() {
    if(!this.recording) return;
    let paused = this.userPaused || document.hidden;
    if(paused == this.paused) return;
    this.paused = paused;
    for(let clip of [this.clip1, this.clip2]) {
      let recorder = clip.recorder;
      if(paused && recorder?.state == "recording") recorder.pause();
      else if(!paused && recorder?.state == "paused") recorder.resume();
    }
    for(let task of [this.cycler, this.progress]) {
      if(paused) task.pause();
      else task.resume();
    }
  }

  async stop() {
    this.recording = false;
    unlisten(this.visibilityListener);
    this.visibilityListener = null;
    this.stopSchedules();
    if(this.cycle == 0)
      return await this.clip1.stop();
    else if(this.cycle & 1) {
      await this.clip2.stop();
      return await this.clip1.stop();
    } else {
      await this.clip1.stop();
      return await this.clip2.stop();
    }
  }
}

/**
class CueZones

  Review's cue zones: up to four rectangles on the camera's picture, each with an action.
  A cue is something of the player's moved into a zone and held there for a moment (the
  stash's zoneHold, in seconds): a head leaned or nodded, a shoulder, an elbow lifted, a
  hand, whatever the player has free. Players place the zones where their own cues land:
  a trumpeter might lean, and a pianist lift an elbow. The cue does the zone's action: it
  turns the page forward or back, or goes to the next or previous bookmark, as a pedal
  does (see Layout.turn). They're meant for practice, where a page turned by mistake does
  no great harm.

  The zones are drawn over Review's video, the camera's picture as Review shows it,
  mirrored or not (see the stash's mirror), and set up there, on the video, by the
  player. A zone out of use is parked at its home (see CueZones.homes), the middle of a
  side of the picture, mostly outside it: a small sliver of it shows, to be dragged in.
  Dragged into the picture, it's in use, and does at first the action its home suggests:
  from the right, a page forward. It shows its action as an icon (see CueZones.icons). A
  tap on it changes its action to the next of CueZones.cycle, and it can be dragged
  elsewhere, or back out of the picture, which parks it again. A zone in use has a grip at
  its bottom right corner: dragging the grip sizes the zone, its width and its height,
  while its top left corner stays put.

  The stash's zones keeps each zone's action (one of CueZones.actions, "Off" if it's
  parked), its center, as fractions of the picture's width and height as the video shows
  it, and its width and height (w and h), as fractions of the picture's too. So a zone
  placed by the player's left ear stays by it, mirrored or not. A zone keeps its size
  while it's parked, and has it again when it's dragged back in.

  How a cue is noticed: ten times a second, the camera's picture is drawn small
  (CueZones.width pixels across) and in grey, and compared with a picture of the background,
  the room and the player, built up slowly from the pictures before it (see CueZones.drift).
  A zone is filled when much of it differs from the background (CueZones.full), and empty
  again when little of it does (CueZones.empty). Once it has been filled for zoneHold
  seconds, its action is done, once: the zone must empty before it can act again. While a
  zone fills, a sweep of light goes around it, so that a cue given by mistake can be taken
  back in time.

  Some changes aren't a cue: the light going on, or the camera being moved. Then most of
  the picture outside the zones differs (CueZones.upheaval), and the background starts
  afresh from the picture, with no action done. A thing left in a zone becomes background
  after a while (CueZones.absorbMs), so the zone works again. That works the other way, too:
  a head that rests in a zone becomes background, and then moving it out of the zone is
  as much a cue as moving it in.

  The pictures come from a video element of the zones' own, playing the camera, not from
  Review's video, which shows the recording while it's replayed.

  Cueing is off at first (the stash's zonesOn), and turned on by the Cues button in
  Review's options. While it's off, the zones aren't shown and the camera isn't watched,
  s.t. Review used only to watch and replay costs nothing for them. The Reset button there
  parks every zone, at its first size (see CueZones.reset).
**/

class CueZones {
  static actions = ["Off", "Next page", "Previous page", "Next bookmark", "Previous bookmark"];
  static cycle = CueZones.actions.slice(1); // the actions a tap on a zone in use goes through, in turn
  // Each action's icon, as a zone in use shows it, with the page turn that does it (see
  // Layout.turn): which way, and whether by bookmark. The previous page and bookmark show
  // the next's icon flipped left for right (flip, see .Review__zoneIcon-flip), s.t. its
  // arrow points back.
  static icons = {
    "Next page": { svg: "Next Page", how: "next", bookMarks: false },
    "Previous page": { svg: "Next Page", flip: true, how: "prev", bookMarks: false },
    "Next bookmark": { svg: "Next Mark", how: "next", bookMarks: true },
    "Previous bookmark": { svg: "Next Mark", flip: true, how: "prev", bookMarks: true },
  };
  // Each zone's home, where it's parked out of use, as fractions of the picture's width and
  // height: the middles of the sides. And what a zone starts with, dragged in from there:
  // its action, a page forward from the right, back from the left, and the next bookmark
  // from the top, the previous from the bottom; and its size, w and h, as fractions of the
  // picture's width and height, tall at the sides, wide at the top and the bottom.
  static homes = [
    { name: "top", x: 0.5, y: 0, action: "Next bookmark", w: 0.3, h: 0.2 },
    { name: "right", x: 1, y: 0.5, action: "Next page", w: 0.15, h: 0.35 },
    { name: "bottom", x: 0.5, y: 1, action: "Previous bookmark", w: 0.3, h: 0.2 },
    { name: "left", x: 0, y: 0.5, action: "Previous page", w: 0.15, h: 0.35 },
  ];
  static parkedEm = 3.6; // a parked zone's width and height, in ems: big enough that the sliver showing can be dragged
  static edge = 0.04; // a zone let go with its center this close to the picture's edge, or past it, is parked
  static tapPx = 6; // a press that moves less than this far is a tap, not a drag
  static minSize = 0.05; // a zone's least width and height, as fractions of the picture's
  static width = 64; // the width, in pixels, of the picture that's compared with the background
  static tickMs = 100; // how often the picture is compared
  static changed = 28; // how much a pixel's grey (0 to 255) must differ from the background's to count
  static full = 0.35; // a zone is filled when at least this fraction of its pixels differ
  static empty = 0.15; // and empty again when less than this fraction does
  static upheaval = 0.6; // when this fraction of the pixels outside the zones differ, the whole picture changed
  static absorbMs = 5000; // a zone filled this long takes what fills it as background
  static drift = 0.05; // how far, at each comparison, the background moves toward the picture

  timer = null;
  background = null; // the background's grey, a Float32Array of CueZones.width by the picture's height
  states = []; // for each zone: { since, done }, when it was filled (performance.now()), and whether it acted
  spots = []; // the rectangles on the video, one per zone

  constructor(review) {
    this.review = review;
    let stash = this.stash = review.stash;
    // Zones saved by an earlier design (more of them, or without sizes) start afresh,
    // every one parked at its home.
    if (!Array.isArray(stash.zones) || stash.zones.length != CueZones.homes.length
        || stash.zones.some((zone) => zone.w == null || !(zone.action in CueZones.icons || zone.action == "Off")))
      stash.zones = CueZones.homes.map(({ x, y, w, h }) => ({ action: "Off", x, y, w, h }));
    stash.zoneHold ??= 0.4;
    stash.zonesOn ??= false;
    this.states = stash.zones.map(() => ({ since: null, done: false }));
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    this.video = review.zoneVideo;
    this.video.muted = true;

    // The zones on the video, each at its place, or parked at its home. Each has a place
    // for its action's icon, and a grip, to size it by (see CueZones.resize).
    stash.zones.forEach((_zone, i) => {
      let spot = helm(`<div class="Review__zone" data-home="${CueZones.homes[i].name}"><span class="Review__zoneIcon"></span><div class="Review__zoneGrip"></div></div>`);
      review.zonesElm.append(spot);
      this.spots.push(spot);
      review.panel.listeners.push(listen(spot, "pointerdown", (e) => this.press(e, i)));
      this.place(i);
    });

    // In the options: Cues, which turns cueing on and off, and Reset (see the class
    // comment). Cues is an onOff button, whose state ButtonGroup keeps in its props under
    // the button's own tag, so it's copied to and from the stash's zonesOn.
    let props = { Cues: stash.zonesOn };
    this.buttons = new ButtonGroup(props, {
      Cues: { svg: "Caesura", onOff: true },
      Reset: { svg: "Reset" },
    }, (_e, _prop, tag) => {
      if (tag == "Cues") this.power(props.Cues);
      else this.reset();
    });
    this.buttons.elm.style.justifyContent = "space-evenly";
    review.zoneButtonsElm.replace(this.buttons.elm);

    // How long a cue is held in a zone for its action.
    this.sliders = new SliderGroup(stash, {
      zoneHold: { min: 0.2, max: 1.5, step: 0.1, msg: (_tag, value) => `Hold: ${noTranslate(Number(value).toFixed(1) + "s")}` },
    });
    review.zoneSlidersElm.replace(this.sliders.elm);
    this.power(stash.zonesOn);
  }

  power(on) {
    // Turn cueing @on or off: show or hide the zones, and watch the camera, or stop. The
    // background starts afresh when it's turned on, from the picture then.
    this.stash.zonesOn = on;
    this.review.zonesElm.classList.toggle("Review__zones-off", !on);
    this.background = null;
    this.states = this.states.map(() => ({ since: null, done: false }));
    this.video.srcObject = on ? this.mediaStream : null;
    if (on && this.mediaStream) this.video.play().catch(() => {}); // autoplay plays it too, where it's allowed
  }

  reset() {
    // Park every zone at its home, with no action, at the size it first had.
    this.stash.zones = CueZones.homes.map(({ x, y, w, h }) => ({ action: "Off", x, y, w, h }));
    this.states = this.states.map(() => ({ since: null, done: false }));
    this.spots.forEach((_spot, i) => this.place(i));
    this.background = null;
  }

  destructor() {
    clearInterval(this.timer);
    this.timer = null;
    this.video.srcObject = null;
  }

  start(mediaStream) {
    // Watch @mediaStream, the camera's, which is new when Review restarts, if cueing is on
    // (see CueZones.power). The background starts afresh from its first picture.
    this.mediaStream = mediaStream;
    this.power(this.stash.zonesOn);
    this.timer ??= setInterval(() => this.check(), CueZones.tickMs);
  }

  place(i) {
    // Put zone @i where the stash says, at its size, showing its action's icon, or, if it's
    // off, parked at its home, smaller, showing no icon. Its data-action says its action,
    // for whoever reads the page: the icon is a picture.
    let zone = this.stash.zones[i], spot = this.spots[i], parked = zone.action == "Off";
    spot.classList.toggle("Review__zone-off", parked);
    spot.dataset.action = zone.action;
    let icon = CueZones.icons[zone.action], iconElm = spot.firstChild;
    iconElm.innerHTML = parked ? "" : iconSvg(icon.svg);
    iconElm.classList.toggle("Review__zoneIcon-flip", !parked && !!icon.flip);
    let { x, y } = parked ? CueZones.homes[i] : zone;
    let parkedSize = { width: `${CueZones.parkedEm}em`, height: `${CueZones.parkedEm}em` };
    Object.assign(spot.style, { left: `${x * 100}%`, top: `${y * 100}%` }, parked ? parkedSize : this.size(i));
  }

  size(i) {
    // Zone @i's size in use, as its style's width and height, percents of the picture's.
    let zone = this.stash.zones[i];
    return { width: `${zone.w * 100}%`, height: `${zone.h * 100}%` };
  }

  press(e, i) {
    // Handle a press on zone @i (the pointerdown @e). A tap changes its action to the next
    // of CueZones.cycle, unless it's parked. A drag moves it, at its full size: let go
    // within the picture, it's in use there, doing the action its home suggests if it was
    // parked; let go at the picture's edge or past it, it's parked again. A drag of its grip
    // sizes it instead (see CueZones.resize). The press is the zone's alone: not a drag of the panel (see Surface in common.js), and not a long
    // press that would summon the menu (see Gestures.watch in main.js).
    e.taken = true;
    e.stopPropagation();
    e.preventDefault();
    let spot = this.spots[i], zone = this.stash.zones[i], home = CueZones.homes[i];
    spot.setPointerCapture(e.pointerId);
    // A press on a zone's grip sizes it, rather than moving it. The grip shows only while
    // the zone is in use (see .Review__zoneGrip).
    if (e.target.closest(".Review__zoneGrip")) return this.resize(e, i);
    // A parked zone comes out centered under the pointer, which pressed the sliver of it
    // that shows; a zone in use moves with the pointer from where it was pressed, perhaps
    // its edge.
    let box = getBox(this.review.zonesElm);
    let from = zone.action != "Off" ? zone : { x: (e.clientX - box.x) / box.width, y: (e.clientY - box.y) / box.height };
    let moved = false, x = from.x, y = from.y;
    let mv = listen(spot, "pointermove", (emv) => {
      let dx = emv.clientX - e.clientX, dy = emv.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < CueZones.tapPx) return;
      moved = true;
      // It may go a little past the picture's edge, to be parked.
      x = clamp(from.x + dx / box.width, -0.1, 1.1);
      y = clamp(from.y + dy / box.height, -0.1, 1.1);
      spot.classList.remove("Review__zone-off");
      Object.assign(spot.style, { left: `${x * 100}%`, top: `${y * 100}%` }, this.size(i));
    });
    let up = listen(spot, ["pointerup", "pointercancel"], (eup) => {
      unlisten(mv);
      unlisten(up);
      if (moved) {
        let inside = Math.min(x, 1 - x, y, 1 - y) > CueZones.edge;
        if (!inside) Object.assign(zone, { action: "Off", x: home.x, y: home.y });
        else Object.assign(zone, { action: zone.action == "Off" ? home.action : zone.action, x, y });
      } else if (eup.type == "pointerup" && zone.action != "Off")
        zone.action = CueZones.cycle[(CueZones.cycle.indexOf(zone.action) + 1) % CueZones.cycle.length];
      this.states[i] = { since: null, done: false };
      this.place(i);
    });
  }

  resize(e, i) {
    // Handle a drag of zone @i's grip, at its bottom right corner (the pointerdown @e, whose
    // pointer press has captured): the corner follows the pointer, and the top left corner
    // stays put. The zone stays within the picture, and no smaller than CueZones.minSize
    // either way.
    let spot = this.spots[i], zone = this.stash.zones[i], box = getBox(this.review.zonesElm);
    let left = zone.x - zone.w / 2, top = zone.y - zone.h / 2;
    // The pointer pressed somewhere on the grip, near the corner: keep it that far from the
    // corner, s.t. the zone doesn't jump as the drag starts.
    let dx = zone.x + zone.w / 2 - (e.clientX - box.x) / box.width;
    let dy = zone.y + zone.h / 2 - (e.clientY - box.y) / box.height;
    let mv = listen(spot, "pointermove", (emv) => {
      let right = Math.max(left + CueZones.minSize, Math.min(1, (emv.clientX - box.x) / box.width + dx));
      let bottom = Math.max(top + CueZones.minSize, Math.min(1, (emv.clientY - box.y) / box.height + dy));
      Object.assign(zone, { w: right - left, h: bottom - top, x: (left + right) / 2, y: (top + bottom) / 2 });
      this.place(i);
    });
    let up = listen(spot, ["pointerup", "pointercancel"], () => {
      unlisten(mv);
      unlisten(up);
      this.states[i] = { since: null, done: false };
    });
  }

  check() {
    // Compare the camera's picture with the background, and do the action of a zone that's
    // been filled long enough (see the class comment).
    let { video, stash } = this, zones = stash.zones;
    if (!stash.zonesOn || document.hidden || video.readyState < 2 || !video.videoWidth) return;
    if (zones.every((zone) => zone.action == "Off")) {
      this.background = null; // A zone turned on later starts from a fresh background.
      return;
    }
    let w = CueZones.width, h = Math.max(1, Math.round((w * video.videoHeight) / video.videoWidth)), n = w * h;
    if (this.canvas.width != w || this.canvas.height != h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.background = null;
    }
    this.ctx.drawImage(video, 0, 0, w, h);
    let rgba = this.ctx.getImageData(0, 0, w, h).data, grey = new Float32Array(n);
    for (let i = 0; i < n; i++) grey[i] = (2 * rgba[4 * i] + 5 * rgba[4 * i + 1] + rgba[4 * i + 2]) / 8;
    if (!this.background) return this.restart(grey);
    let background = this.background;

    // Which zone, if any, each pixel is in. The zones are placed on the video, which may
    // show the picture flipped left for right (see the stash's mirror). A zone's rx and ry
    // are half its width and height, in the small picture's pixels.
    let flip = stash.mirror == "Mirror";
    let spotOf = new Int8Array(n).fill(-1);
    zones.forEach((zone, z) => {
      if (zone.action == "Off") return;
      let rx = (zone.w * w) / 2, ry = (zone.h * h) / 2;
      let cx = (flip ? 1 - zone.x : zone.x) * w, cy = zone.y * h;
      for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(h - 1, Math.ceil(cy + ry)); y++)
        for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(w - 1, Math.ceil(cx + rx)); x++)
          if (Math.abs(x + 0.5 - cx) <= rx && Math.abs(y + 0.5 - cy) <= ry) spotOf[y * w + x] = z;
    });

    // Count the pixels that differ from the background, in each zone and outside them all.
    let outside = 0, outsideChanged = 0, sizes = zones.map(() => 0), changed = zones.map(() => 0);
    for (let i = 0; i < n; i++) {
      let differs = Math.abs(grey[i] - background[i]) > CueZones.changed, z = spotOf[i];
      if (z < 0) {
        outside++;
        if (differs) outsideChanged++;
      } else {
        sizes[z]++;
        if (differs) changed[z]++;
      }
    }
    if (outside && outsideChanged / outside > CueZones.upheaval) return this.restart(grey);

    let now = performance.now();
    zones.forEach((zone, z) => {
      let state = this.states[z], fill = 0;
      if (zone.action == "Off" || !sizes[z]) state.since = null;
      else {
        let filled = changed[z] / sizes[z];
        if (state.since == null) {
          if (filled >= CueZones.full) state.since = now;
        } else if (filled < CueZones.empty) Object.assign(state, { since: null, done: false });
        else if (now - state.since > CueZones.absorbMs) {
          // Something's been left in the zone: it's background now.
          for (let i = 0; i < n; i++) if (spotOf[i] == z) background[i] = grey[i];
          Object.assign(state, { since: null, done: false });
        }
        if (state.since != null && !state.done) {
          fill = Math.min(1, (now - state.since) / (stash.zoneHold * 1000));
          if (fill >= 1) {
            state.done = true;
            fill = 0;
            this.act(z);
          }
        }
      }
      this.spots[z].style.setProperty("--fill", fill);
    });

    // The background drifts toward the picture, s.t. the player's slow moves become part of
    // it, but not in a filled zone: a cue held there mustn't fade into the background.
    for (let i = 0; i < n; i++) {
      let z = spotOf[i];
      if (z >= 0 && this.states[z].since != null) continue;
      background[i] += (grey[i] - background[i]) * CueZones.drift;
    }
  }

  restart(grey) {
    // Start the background afresh from the picture @grey, every zone empty.
    this.background = grey;
    this.states = this.states.map(() => ({ since: null, done: false }));
    this.spots.forEach((spot) => spot.style.setProperty("--fill", 0));
  }

  act(z) {
    // Do zone @z's action, a page turn as a pedal's (see Layout.turn), and flash the zone,
    // to show it was done.
    let spot = this.spots[z], { how, bookMarks } = CueZones.icons[this.stash.zones[z].action];
    spot.classList.remove("Review__zone-done");
    void spot.offsetWidth; // Restart the flash's animation, if it's still running.
    spot.classList.add("Review__zone-done");
    Layout.turn(how, bookMarks);
  }
}

/**
class Review

  Implements an Audio/Visual feedback tool. 

  It has functionality to display an attached camera's output as video,
  mirrored or not (see Video Direction in its options), for use as a practice aid.

  It  continuously record the audio/video from the attached camera/microphone,
  and can play back the previous ~60 seconds (configurable) on demand. It
  does this by saving a configurable number of video clips, each of a
  configurablel duration, that it continually prunes. It intentionally
  does not offer functionality to save the recorded clips: it functions
  exculuively as an "instant replay" practice aid.

  If provides a waveform visualization over a waterfall spectrogram.

  It has cue zones, too: rectangles on the video where a head, an elbow, a hand, held
  there for a moment, turns the page or goes to a bookmark (see CueZones).
*/
class Review {

  static css = css(
    "Review",
    `
     .Review {
       width: 22em;
       height: 22em;
       text-align:center;
       padding: .5em;
     }
    .Review__viewer {
      width: calc(100% - 1em);
      position:absolute;
    }
    .Review__video {
      top: 0;
      width: 100%;
      border-radius: var(--border-radius);
    }
    .Review__waveview {
       top: 0;
       width: 100%;
       position:absolute;
       background-color:#ccc;
       border-radius: var(--border-radius);
    }
    .Review__spectrogram {
      position:absolute;
      width:100%;
      height:100%;
    }
    .Review__guide {
      position:absolute;
      bottom: 0;
      height: 2.2em;
      border-left: 1px solid #fff8;
      padding-left: .2em;
      font-size: .7em;
      line-height: 1;
      color: #fffc;
      text-shadow: 0 0 .2em #000a;
      white-space: nowrap;
    }
    .Review__waveform {
      position:absolute;
      width:100%;
      height:100%;
      top: 0;
      left:0;
    }
    .Review__video__reflect {
      transform: rotateY(180deg);
      -webkit-transform:rotateY(180deg); /* Safari and Chrome */
      -moz-transform:rotateY(180deg); /* Firefox */
    }
    .Review__videoControls
    { height: 5.5em; /* tall enough for scrubber, including time readout */
    }
    .Review__mediaControls
    { width:30%;
      padding: 1em 0em 0em 1em;
      position:absolute;
      left: 0;
      bottom: .8em;      
    }
    .Review__scrubber
    { width:65%;
      position: absolute;
      bottom:0;
      right:0;
    }
    .Review__options {
      width: calc(100% - 1em);
       position:absolute; 
       overflow-y: auto; /* by a drag (see dragScroll in common.js) when it's taller than the video */
    }
    /* The cue zones (see CueZones): the rectangles lie over the video, in a box of its size. */
    .Review__zones {
      position:absolute;
      left:0;
      width:100%;
      overflow:hidden;
      pointer-events:none;
    }
    .Review__zones-off { /* Cueing is off (see CueZones.power). */
      display:none;
    }
    .Review__zone {
      position:absolute;
      transform: translate(-50%, -50%);
      box-sizing: border-box;
      border-radius: .4em;
      border: 2px solid #fffc;
      box-shadow: 0 0 .2em #000a, inset 0 0 .2em #000a;
      /* the sweep of light that goes around while a cue is held in the zone: --fill goes from 0 to 1 */
      background: conic-gradient(#fffa calc(var(--fill, 0) * 1turn), #0003 0);
      display:flex;
      flex-direction:column;
      align-items:center;
      justify-content:center;
      color:#fff;
      pointer-events:auto;
      touch-action:none;
      cursor:grab;
    }
    /* A zone's action, as an icon (see CueZones.icons), white, with a dark halo s.t. it
       shows on any picture; no bigger than the zone, however small it's made. */
    .Review__zoneIcon {
      display:flex;
      width:2.4em;
      height:2.4em;
      max-width:70%;
      max-height:70%;
      filter: drop-shadow(0 0 .1em #000) drop-shadow(0 0 .1em #000);
    }
    .Review__zoneIcon svg {
      width:100%;
      height:100%;
    }
    /* The previous page's and bookmark's icon: the next's, flipped s.t. its arrow points back. */
    .Review__zoneIcon-flip {
      transform: scaleX(-1);
    }
    /* A zone's grip, at its bottom right corner, to size it by (see CueZones.resize):
       an L of the border's color, a little inside the corner, on a square big enough for a
       finger. */
    .Review__zoneGrip {
      position:absolute;
      right:0;
      bottom:0;
      width:1.6em;
      height:1.6em;
      box-sizing:border-box;
      border-right: 3px solid #fffc;
      border-bottom: 3px solid #fffc;
      border-bottom-right-radius: .4em;
      cursor:nwse-resize;
    }
    /* A parked zone, out of use: a faint sliver at the picture's edge, to be dragged in. */
    .Review__zone-off {
      border-style: dashed;
      background: #0003;
      opacity: .7;
    }
    .Review__zone-off .Review__zoneGrip { /* A parked zone isn't sized: it's dragged in first. */
      display:none;
    }
    /* a flash when the zone's action is done */
    .Review__zone-done {
      animation: Review__zoneDone 500ms ease-out;
    }
    @keyframes Review__zoneDone {
      from { background: #fff; }
    }
    /* The zones' own copy of the camera, never seen (see CueZones). It's in the page, rather
       than detached, since a detached video may not play on iOS. */
    .Review__zoneVideo {
      position:absolute;
      width:2px;
      height:2px;
      opacity:0;
      pointer-events:none;
    }
    /* how the cue zones are set up, on the video (see CueZones) */
    .Review__zoneHint {
      font-size:.8em;
      color: var(--label-color);
      margin: .3em 0 .6em;
    }
    /* a drop-down for the microphone and one for the camera, each by its icon */
    .Review__devices {
      display:grid;
      grid-template-columns: auto 1fr auto 1fr;
      align-items:center;
      gap:.3em;
      margin: .6em 0 .8em;
      font-size: .8em;
    }
    .Review__deviceIcon {
      width:1.6em;
      height:1.6em;
    }
    .Review__devices .Select__toggle { /* long device names end in an ellipsis */
      display:block;
      white-space:nowrap;
      overflow:hidden;
      text-overflow:ellipsis;
      line-height:2.6em;
      text-align:left;
    }
   .Review__controls {
      position:absolute;
      width:calc(100% - 1em);
      bottom:0em;
      height:3em;
      padding: 1em 0em 1em 0em;
      border-top: 1px solid #aaa;
     }
    `
  );

  mediaDevicesSpec = {};
  mediaStream = null;
  closed = false;
  waveFrame = null;
  blinkSchedule = new Schedule();
  restartId = 0;
  recorder = new Recorder();

  // At any time, the Reviewer will be either in state "Live"
  // (live video is recorded and displayed), or in state "Replay"
  // (recorded video is displayed) 
  state = "Live"; // one of "Live" or "Replay"
  listeners = [];
  audioBuf = new Uint8Array(2048); // power of 2
  actx = null;

  /*
      Ascii art dom hierarchy. 
              
                                          elm
                                           |
                         -------------------------------------------
                        /                    \                      \
                       /                      \                      \
                    viewer (1)               options (1)             controls
                     /
             -----------------------------------------------------
            /       \              \           \        /       \
        video (2)   waveview (2)  zonesElm (3) zoneVideo (3) scrubber playpause
                   /    \
        spectrogram     waveform
                          \
                      waveformPath
                 
     Notes:
       (1) at any time, only one of viewer and options is visible
       (2) at any time, only one of video and waveview is visible
       (3) zonesElm holds the cue zones' spots, over the video, and zoneVideo is their
           own unseen copy of the camera (see CueZones)

   */

  elm = helm(`
     <div class="Review">
       <div data-tag="viewer" class="Review__viewer">
         <video crossorigin="anonymous" data-tag="video" class="Review__video Review__video__reflect" autoplay playsinline webkit-playsinline></video>
         <div data-tag="zonesElm" class="Review__zones"></div>
         <video data-tag="zoneVideo" class="Review__zoneVideo" muted autoplay playsinline webkit-playsinline></video>
         <div data-tag="waveview" class="Review__waveview hidden">
           <div data-tag="spectrogram" class="Review__spectrogram"></div>
           <canvas height="256" width="${this.audioBuf.length}" data-tag="waveform" class="Review__waveform"></canvas>
         </div>

         <div data-tag="videoControls" class="Review__videoControls">
           <div data-tag="mediaControlsElm"></div>
           <div data-tag="scrubberElm"></div>
         </div>
       </div>

       <!--  Options Panel -->
       <div data-tag="options" class="Review__options hidden">
         <!-- The devices' drop-downs come first: an open drop-down's list stops at the
              face's bottom, which scrolls (see buildOptions), so a drop-down low in it
              would have little room. -->
         <div class="Panel__heading Panel__heading-first">Input Devices</div>
         <div class="Review__devices">
           ${iconSvg("Mike", { class: "Review__deviceIcon" })}<div data-tag="audioSelect"></div>
           ${iconSvg("Video", { class: "Review__deviceIcon" })}<div data-tag="videoSelect"></div>
         </div>
         <div class="Panel__heading">Video Direction</div>
         <div data-tag="videoMirrorGroupElm"></div>
         <div class="Panel__heading">Review Length</div>
         <div data-tag="videoReplayGroupElm"></div>
         <div class="Panel__heading">Cue Zones</div>
         <div data-tag="zoneButtonsElm"></div>
         <div class="Review__zoneHint">With Cues on, drag a zone in from the edge of the
           video, tap it to change what it does, drag its corner to size it, and drag it back
           out to put it away. Reset puts every zone away.</div>
         <div data-tag="zoneSlidersElm"></div>
       </div>
       <!--  Controls Panel -->
       <div data-tag="controlsElm" class="Review__controls"></div>
     </div>
   </div>`);

  constructor(panel) {
    Object.assign(this, dataIndex("tag", this.elm));
    this.panel = panel;
    this.stash = panel.cell.stash;
    panel.body.style.width = "unset";
  }

  stopAnimations() {
    cancelAnimationFrame(this.waveFrame);
    this.waveFrame = null;
    this.blinkSchedule.cancel();
    cancelAnimationFrame(this.blinkSchedule.af);
    this.blinkSchedule.callable = null;
    this.blinking = false;
  }

  destructor() {
    this.closed = true;
    this.stopAnimations();
    if(this.mediaStream) this.mediaStream.getTracks().forEach(track => track.stop());
    if(this.liveSrc) this.liveSrc.disconnect();
    this.recordedSrc?.disconnect();
    this.analyser?.disconnect();
    this.mediaStream = this.liveSrc = this.recordedSrc = this.analyser = null;
    if(this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video.removeAttribute("src");
      this.video.load();
    }
    if(this.videoUrl) URL.revokeObjectURL(this.videoUrl);
    this.videoUrl = null;
    this.recorder.destructor();
    this.zones?.destructor();
  }

  async build() {
    if(this.closed) return;
    let ready = await this.buildOptions();
    if(this.closed) return;
    if(!ready) return this.panel.close(); // no media device(s)

    // build unchanging parts of the media graph (some of it is built dynamically)
    let mediaStream = await navigator.mediaDevices.getUserMedia({
       video: { deviceId: {exact: this.mediaDevicesSpec[this.stash.videoSrc].deviceId}},
       audio: { deviceId: {exact: this.mediaDevicesSpec[this.stash.audioSrc].deviceId}},
    });

    if(this.closed) {
      mediaStream.getTracks().forEach(track => track.stop());
      return;
    }
    this.mediaStream = mediaStream;

    [this.actx, this.bus] = Actx.get();
    this.analyser = this.actx.createAnalyser();
    this.analyser.fftSize = 8192; // Bins fine enough for the spectrogram's low octaves: ~6 Hz at 48 kHz.
    this.analyser.minDecibels = -90;
    this.analyser.minDecibels = -120;
    this.analyser.maxDecibels = -10;
    // this.liveSrc is preconnected to this.mediaStream, whereas this.recordedSrc
    // is preconnected to this.video. According to documentation, they could
    // both connect to this.video, and we'd have a single source for both
    // Live and Replay states. However, the MidiaElementSource did not seem
    // to feed data to the analyser (sigh...it does pass through correcty),
    // so a more complex algorithm had to be implemented where the src is 
    // switched in transitions between Live<->Replay states. The switching
    // is implemented in this.live() and this.replay(...).
    this.recordedSrc = this.actx.createMediaElementSource(this.video);
    this.liveSrc = this.actx.createMediaStreamSource(this.mediaStream);

    // build gui components
    this.buildControls();
    this.buildViewer();

    // go live!
    try {
       this.live();
    } catch(error) {
      dialog(`Can't record video because:<br>"${escapeHtml(String(error))}"<br>
            <br>Disabling this tool.`);
      _menu_.enableCells(["more/review"], false);
      return this.panel.close();
    }
    this.zones.start(this.mediaStream);
  }

  buildControls() {
    this.controls = new ButtonGroup(Object.assign(this.stash, { mode: "Video"}),
      { Video: { svg: "Replay", radio: "mode" },
        Wave: { svg: "Wave", radio: "mode" },
        Options: { svg: "Options", radio: "mode" }
      }, (e, prop, tag) => { 
      if (tag == "Video") {
        this.viewer.classList.remove("hidden");
        this.video.classList.remove("hidden");
        this.zonesElm.classList.remove("hidden");
        this.waveview.classList.add("hidden");
        this.options.classList.add("hidden");
      }
      else if (tag == "Wave") {
        this.waveview.classList.remove("hidden");
        this.viewer.classList.remove("hidden");
        this.video.classList.add("hidden");
        this.zonesElm.classList.add("hidden"); // The zones still work, unseen.
        this.options.classList.add("hidden");
        this.wave();
      }
      else { // tag == "Options"
        this.options.classList.remove("hidden");
        this.viewer.classList.add("hidden");
      }
    });

    this.controlsElm.replaceWith(this.controls.elm);
    this.controls.elm.classList.add("Review__controls");
    this.controls.refresh();
  }

  async buildOptions() {
    let permissionStream;
    try {
      permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      if(this.closed) return false;
      this.devices = await navigator.mediaDevices.enumerateDevices();
    } catch (error) {
      if(this.closed) return false;
      // Report the actual failure rather than always blaming permissions — the
      // most common real cause is NotReadableError (device busy, or the OS audio/
      // video stack was reset out from under a long-lived tab), which a reload fixes.
      console.error("Review getUserMedia failed:", error.name, error.message);
      let detail =
        error.name == "NotAllowedError"  ? "Permission to use the camera/microphone was denied or dismissed." :
        error.name == "NotReadableError" ? "The camera/microphone is unavailable — it's in use by another app, or the system audio/video stack was reset. <strong>Reloading Podium usually fixes this.</strong>" :
        error.name == "NotFoundError"    ? "No camera or microphone was found on this device." :
        error.name == "OverconstrainedError" ? "No device matches the requested audio+video constraints." :
        `${error.name}: ${error.message}`;
      dialog(`<strong>Can't access the audio/video device.</strong><br><br>
        <div style="text-align:left">${detail}</div><br>
        Also worth checking: the device is plugged in and not held by another app, and this site's browser permissions.<br>
        <a href="http://www.google.com/search?q=How+to+set+browser+permissions">How to set browser permissions</a>`);
      return false;
    } finally {
      // This stream only unlocks device enumeration; recording uses the selected devices.
      permissionStream?.getTracks().forEach(track => track.stop());
    }
    if(this.closed) return false;

    // Build widgets for Options Panel
    let mediaDevicesSpec = this.mediaDevicesSpec;

    // Set stash defaults for first-time open (ButtonGroup.refresh() reads these)
    this.stash.mirror ??= "Mirror";
    this.stash.replay ??= 15;

    // Build ButtonGroup to choose mirrored vs unmirrored video:
    this.videoMirrorGroup = new ButtonGroup(this.stash,
      { Front: { svg: "Flute Flipped", radio: "mirror" },
        Mirror: { svg: "Flute Mirrored", radio: "mirror" },
      }, (e, prop, tag) => {
      if (tag == "Front") this.video.classList.remove("Review__video__reflect");
      else this.video.classList.add("Review__video__reflect");
    });
    this.videoMirrorGroupElm.replace(this.videoMirrorGroup.elm);

    this.videoMirrorGroup.elm.style.justifyContent = "space-evenly"; // really????

    // initialize mirror setting
    if (this.stash.mirror == "Front") this.video.classList.remove("Review__video__reflect");

    // Build slidergroup to set video replay time:
    this.videoReplayGroup = new SliderGroup(this.stash, {
      // 5s to 10 minutes. With curve 2 the slider's position is squared, so the short lengths,
      // the ones most used, get most of its travel: halfway is about 2.5 minutes.
      replay: { min: 5, max: 600, step: 5, curve: 2, value: 15, msg: (tag, value) => {
        let time = (s) => s < 60 ? `${s}s` : `${Math.floor(s / 60)}m` + (s % 60 ? ` ${s % 60}s` : "");
        return `Last ${time(value)}`;
      }}
    }, async () => {
      await this.restart();
    });

    this.videoReplayGroupElm.replace(this.videoReplayGroup.elm);

    // A drop-down for each kind of input device, listing the devices by name. The stash
    // keeps a device as "Audio <n>" or "Video <n>", its place among those of its kind.
    for (let [kind, prefix, prop] of [["audioinput", "Audio", "audioSrc"], ["videoinput", "Video", "videoSrc"]]) {
      let names = {}; // device name -> stash key
      for (let device of this.devices.filter((device) => device.kind == kind)) {
        let key = `${prefix} ${Object.keys(names).length + 1}`;
        let name = device.label || key, n = 1;
        while (names[name]) name = `${device.label || key} (${++n})`; // Two of the same model.
        names[name] = key;
        mediaDevicesSpec[key] = device;
      }
      if (!mediaDevicesSpec[this.stash[prop]]) this.stash[prop] = `${prefix} 1`; // The device it had is gone.
      let current = Object.keys(names).find((name) => names[name] == this.stash[prop]);
      let select = new Select(Object.keys(names), current, this.panel, () => false); // The names come from the hardware.
      select.focusOnBuild = false; // There are two side by side, and a focused one would look chosen.
      this[prop == "audioSrc" ? "audioSelect" : "videoSelect"].replaceWith(select.elm);
      listen(select.toggle, "SELECTED", async (e) => {
        if (names[e.detail] == this.stash[prop]) return; // Also fired for the initial choice.
        this.stash[prop] = names[e.detail];
        this.mediaStream.getTracks().forEach(track => track.stop());
        await this.restart();
      });
    }

    this.zones = new CueZones(this);
    // The options face is as tall as the video, and scrolls by a drag when its options
    // are taller (see dragScroll in common.js). A press on a button, a slider, or a
    // drop-down is left to it.
    this.options.classList.add("DragScroll");
    this.panel.listeners.push(dragScroll(this.options, {
      skip: (e) => !!e.target.closest("[data-button], .Slider, .Select__toggle, .Select__frame"),
    }));
    return true;
  }

  buildViewer() {
    // Add media controls (Live || Replay / Pause) buttons
    this.mediaControls = new ButtonGroup(
      { state: "Live" },
      { Replay: { svg: "Play", redo: true, radio: "state" },
        Pause: { svg: "Pause", redo: true, radio: "state" },
      }, (e, prop, tag) => {
      if(this.state == "Replay") {
        if(tag == "Replay") {
          if(this.scrubber.dataIndex["time_slider"].pos == 1) this.live();
          else this.video.play();
        }
        else this.video.pause();
      }
      else { // input == "live"
        if(tag == "Replay") {
          this.recorder.resume();
          this.video.play();
        }
        else { // tag == "Pause"
          this.recorder.pause();
          this.video.pause();
        }
      }
    });

    this.mediaControlsElm.replace(this.mediaControls.elm);
    this.mediaControls.elm.classList.add("Review__mediaControls");

    // add video scrub bar
    this.scrubber = new SliderGroup({time:1}, {
      // the readout counts back from now (the scrubber's right end): "−1:05" is 1:05 ago
      time: {min:0, max:0, step:1, value:0,
      msg: (tag, value) => {
        let max = this.scrubber?.defs.time.max ?? value; // msg runs once before this.scrubber is set.
        let back = Math.max(0, Math.round((max - value) / 1000));
        return (back ? "\u2212" : "") + Math.floor(back / 60) + ":" + String(back % 60).padStart(2, "0");
      }}},
      (e, tag, value, scrubber) => { 
        if (e.type == "change") {
          if(this.state == "Live") this.replay(value);
          else { // this.state == "Replay" 
           if(scrubber.dataIndex["time_slider"].pos == 1)
           {  // Invoked when state is  Replay, and scrubber dragged all the way to the right.
              // Set logic s.t. a subsequent play button press will transition to live.
             this.setPlayButton("Live");
             this.mediaControls.props.state = "Pause";
             this.mediaControls.refresh();
           }
           else {
             this.setPlayButton("Replay");
             this.video.currentTime = value / 1000;
           }
          }       
        }
     });
    this.scrubberElm.replace(this.scrubber.elm);
    this.scrubber.elm.classList.add("Review__scrubber");

    // define video event handlers

    listen(this.video, ["loadedmetadata"],() => {
      // After video first loads, resize this.elm and its children to
      // accomodate the video's aspect ratio. The face (the viewer or the options) is as
      // tall as the video and its controls, and the options scroll if they're taller
      // (see buildOptions). A very wide camera's short video still gets a face tall
      // enough for a few options, though, with the video centered in it.
      let controlsHeight = this.controls.elm.offsetHeight;
      let videoControlsHeight = this.videoControls.offsetHeight ;
      let videoHeight = this.video.offsetHeight;
      let faceHeight = Math.max(videoHeight + videoControlsHeight, 14 * parseFloat(getComputedStyle(this.elm).fontSize));
      this.video.style.marginTop = this.waveview.style.top = this.zonesElm.style.top =
        pxToEm((faceHeight - videoHeight - videoControlsHeight) / 2, this.panel.elm);
      this.waveview.style.height = this.zonesElm.style.height = pxToEm(videoHeight, this.panel.elm);
      this.viewer.style.height = this.options.style.height = pxToEm(faceHeight, this.panel.elm);
      this.elm.style.height = pxToEm(faceHeight + controlsHeight, this.panel.elm);
      this.buildWave(); 
      }, { once: true }
    );

    this.panel.listeners.push(
      listen(this.video, "timeupdate", () => {
        // update scrubber when playback's currentTime value changes
        if(this.state == "Replay")
           this.scrubber.progress("time", this.video.currentTime * 1000);
        })
    );

    this.panel.listeners.push(
      listen(this.video, "ended", () => {
        // Called when playback reaches the end of recorded media. Sets up 
        // logic s.t. a subsequent play button press will transition to live.
        this.setPlayButton("Live");
        this.mediaControls.props.state = "Pause";
        this.mediaControls.refresh();
        // We use scrubber's pos == 1 as a marker to know when to transition back to recording. It is
        // likely "not quite" 1 on "ended", so force it there:
        this.scrubber.dataIndex["time_slider"].setPos(1);
      })
    );

  }

  buildWave() {
    // append 60 narrow div's to represent time-slice lines of the spectrogram
    let lineCount = 60;
    let lineHeight = parseFloat(this.waveview.style.height) / lineCount;
    for (let i = 0; i < lineCount; i++) this.spectrogram.append(helm(`<div style="height:${lineHeight}em;"></div>`));
    // short guidelines at the bottom
    for (let [hz, label] of [[100, "100 Hz"], [1000, "1 kHz"], [4000, "4 kHz"]])
      this.spectrogram.after(helm(`<div class="Review__guide" style="left:${Review.logX(hz) * 100}%">${label}</div>`));
    // set gradient steps to create a colorful waveform
    this.waveformCtx = this.waveform.getContext("2d");
    let gradient = this.waveformCtx.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, "#f00");
    gradient.addColorStop(0.495, "#008");
    gradient.addColorStop(0.5, "#fff");
    gradient.addColorStop(0.505, "#008");
    gradient.addColorStop(0.5, "#f00");
    gradient.addColorStop(1, "red");
    this.waveformCtx.fillStyle = gradient;
  }

  async live() {
    this.setPlayButton("Live");
    this.state = "Live";
    this.video.muted = true;
    this.video.srcObject = this.mediaStream;
    this.recorder.record(this.mediaStream, this.stash.replay * 1000, this.scrubber);
    this.recordedSrc.disconnect();
    this.liveSrc.connect(this.analyser);
    this.analyser.disconnect();
    this.blink(this.mediaControls.elms.Replay);
    this.scrubber.progress("time", 0, 0, this.stash.replay * 1000);
  }

  async replay(progress = 0) {
    if(this.closed) return;
    this.video.muted = false;
    this.setPlayButton("Replay");
    this.state = "Replay";
    let restartId = this.restartId;
    let recordedData = await this.recorder.stop();
    if(this.closed || restartId !== this.restartId) return; // restart() owns the Review now
    if(!recordedData) {
      // The recorder was already inactive, e.g. its capture track ended (device unplugged).
      toast("Nothing recorded to replay");
      return;
    }
    this.video.srcObject = null;
    this.video.src = this.createVideoUrl(recordedData);
    this.liveSrc.disconnect();
    this.recordedSrc.connect(this.analyser);
    this.analyser.connect(this.bus);
    this.video.currentTime = progress / 1000;
  }

  async restart() {
    // Called when options have changed: restarts the Review with new parameters,
    // but video/recording will be paused
    if(this.closed) return;
    let restartId = ++this.restartId;
    this.mediaStream.getTracks().forEach(track => track.stop());

    let mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: {exact: this.mediaDevicesSpec[this.stash.videoSrc].deviceId}},
      audio: { deviceId: {exact: this.mediaDevicesSpec[this.stash.audioSrc].deviceId}},
    });
    if(this.closed || restartId !== this.restartId) {
      mediaStream.getTracks().forEach(track => track.stop());
      return;
    }
    this.liveSrc?.disconnect();
    this.mediaStream = mediaStream;
    // now (re) start the recorder
    this.recorder.destructor();
    this.recorder = new Recorder();
    this.liveSrc = this.actx.createMediaStreamSource(this.mediaStream);
    this.state = "live";
    this.live();
    this.zones?.start(this.mediaStream); // The zones are made with the options (see buildOptions).
  }

  wave() {
    if(this.closed || this.waveFrame !== null || this.stash.mode != "Wave") return;
    // update spectrogram display and (re)generate wave display
    if(this.stash.mode == "Wave" && !this.video.paused) {
      let buf = this.audioBuf;
      let bufLen = buf.length;
      // Update waterfall spectrogram. The spectrogram consists of
      // a bunch of narrow divs arranged top-to-bottom. Every time runWave
      // is run, it:
      // 1. removes the bottommost div
      // 2. repaints it using frequency data, left-to-right, converting
      //    power to color through this.h2rgba. The frequency scale is logarithmic
      //    (see hzAt): each gradient stop shows the loudest bin it spans.
      // 3. re-inserts div at top
      let freq = this.freqBuf ??= new Uint8Array(this.analyser.frequencyBinCount);
      this.analyser.getByteFrequencyData(freq);
      let line = this.spectrogram.lastElementChild;
      line.remove();
      let binHz = this.actx.sampleRate / this.analyser.fftSize, stops = 256, grad = "linear-gradient(to right";
      let bin = (x) => Math.round(Review.hzAt(x) / binHz);
      for (let i = 0; i <= stops; i++) {
        let lo = bin((i - .5) / stops), hi = Math.max(lo, bin((i + .5) / stops));
        let v = Math.max(...freq.subarray(lo, hi + 1));
        grad += "," + this.h2rgba(v * v) + " " + (i / stops) * 100 + "%";
      }
      line.style.background = grad;
      this.spectrogram.prepend(line);
      // update waveform
      this.analyser.getByteTimeDomainData(buf);
      let ctx = this.waveformCtx;
      ctx.clearRect(0, 0, bufLen, 256);
      ctx.beginPath();
      ctx.moveTo(0, buf[0]);
      for (let i = 1; i < bufLen; i++) ctx.lineTo(i, buf[i]);
      ctx.closePath();
      ctx.fill();
    }
    // Preserve the two-frame cadence, with only one pending loop per Review.
    this.waveFrame = requestAnimationFrame(() => {
      this.waveFrame = requestAnimationFrame(() => {
        this.waveFrame = null;
        this.wave();
      });
    });
  }

  // Utility methods:

  createVideoUrl(media) {
    if(this.closed) return null;
    if (this.videoUrl) URL.revokeObjectURL(this.videoUrl); // clean up previous
    this.videoUrl = URL.createObjectURL(media);
    return this.videoUrl;
  }

  setPlayButton(text) {
    // set the @text of the mediaControls play button: this will be either "Live" or "Replay"
    this.mediaControls.elms.Replay.firstChild.replaceWith(document.createTextNode(text));
  }

  // The spectrogram's frequency scale: logarithmic, from loHz to hiHz
  static loHz = 50;
  static hiHz = 8000;
  static hzAt(x) { return Review.loHz * (Review.hiHz / Review.loHz) ** x; } // the frequency at @x (0 to 1) across it
  static logX(hz) { return Math.log(hz / Review.loHz) / Math.log(Review.hiHz / Review.loHz); } // and where @hz is

  h2rgba(h) {
    // Creates an "rgba(r,g,b,a)" string from a 16-bit
    // integer value h
    let r, b, g, a;
    r = b = g = a = 0;
    let step = 65536 / 3;
    if (h < step) {
      a = h / step;
      b = 256 * a;
    } else {
      a = 1;
      h -= step;
      if (h < step) {
        g = (h / step) * 256;
        b = 256 - g;
      } else {
        h -= step;
        r = (h / step) * 256;
        g = 256 - r;
      }
    }
    return `rgba(${r},${g},${b},${a})`;
  }

  show() {
    schedule(1, () => this.build());
  }

  blink(elm, color= null) {
    if(this.closed) return;
    // Blink the given element by periodically changing its color red<->black 
    if(!color && this.blinking) return;
    if (this.state == "Live") {
      elm.style.color = color;
      this.blinkSchedule.run(_gs_, () => this.blink(elm, color == "red" ? "black" : "red"));
      this.blinking = true;
    }
    else {
      elm.style.color = "black";
      this.blinking = false;
    }
  }
}


