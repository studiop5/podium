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

import { animMs, ButtonGroup, clamp, clearChildren, css, dataIndex, delay, delayMs, dialog, Drag, helm, hide, iconSvg, listen, schedule, Schedule, SliderGroup, Surface, TabView, toast, unlisten, pxToEm, noTranslate,} from "./common.js";
import { pianoSamples } from "./sample.js";
import { panels, ScreenPanel, Select } from "./panel.js";
import { escapeHtml } from "./file.js";
import { Yin } from "./yin.js";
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
      font-family: Bravura;
      height: 4em;
      width: 3.2em;
      top: -.5em;
    }
    .Piano__button {
      position: absolute;
      font-family: Bravura; 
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
    /* a face's list of options takes what height is left, and scrolls if that's too little */
    .Piano__options-face {
      font-size:.75em;
      height:100%;
      box-sizing:border-box;
      display:flex;
      flex-direction:column;
    }
    .Piano__options {
      position:absolute;
      width:27em;
      height:10.25em; /* The Size face's height: the lists in the other faces scroll. */
      top:6em; /* Centered on the keys, which show above and below it, so you can watch them move. */
      z-index:150;
      background: var(--panel-bg);
      border-radius: var(--border-radius);
      overflow:hidden;
      left: calc(50% - 13.5em);
      filter: var(--body-shadow);
      visibility:hidden;
      text-align:center;
      box-shadow: var(--panel-inset-shadow);
      color: var(--body-color);
    }
    .Piano__options__options {
      margin: .6em 2.5em .6em 2.5em;
      padding: 1em;
      font-size: .93em;
      line-height: 1.45em;
      text-align:left;
      background: var(--color-surface-selected);
      border-radius:var(--border-radius);
      position:relative;
      min-height:0;
      overflow-y:auto;
      scrollbar-width:none;
      touch-action:none; /* A drag scrolls it: see buildOptions. */
    }
    .Piano__options__options::-webkit-scrollbar {
      display:none;
    }
    .Piano__options .TabView__faces { /* So a face fills what's below the tabs, not the whole panel. */
      position:relative;
      top:0;
    }
    .Piano__options .Tab__tag { /* Four tabs share the width. */
      width:auto;
      flex:1;
      padding:0 .3em;
      margin:.4em .2em;
    }
    .Piano__options__option {
       /* marker only */
    }
    .Piano__options__option-active {
      background: var(--color-accent);
      border-radius: .2em;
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
    Young: { description: "Thomas Young well temperament (1807), also Luigi Malerbi nr.2 (1794)", frequencies: [261.6255653006, 275.62199471997, 293.00227310437, 310.07474405997, 328.14198392915, 348.83408706747, 367.49599295996, 391.5530240856, 413.43299207996, 438.51190905657, 465.11211608996, 491.10256480205, 523.2511306012], name: "Young" },
  };

  elm = helm(`<div style="justify-content:flex-start;display:flex;" data-tag="body">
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
      this.temperaments[key] = cents;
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
        if (e.code == "Space" && !e.repeat && !e.target.closest?.("input, textarea, [contenteditable]")) {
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
        if (this.optionsButton.firstElementChild.classList.contains("Piano__button-active")) {
          this.optionsButton.firstElementChild.classList.remove("Piano__button-active");
          this.optionsView.elm.style.visibility = "hidden";
        } else {
          this.optionsButton.firstElementChild.classList.add("Piano__button-active");
          this.optionsView.elm.style.top = "" ;
          this.optionsView.elm.style.left = "calc(50% - 13.5em)";
          this.optionsView.elm.style.visibility = "visible";
          this.syncOptions();
        }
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

    this.marker = helm(`<div style="z-index:1000;position:relative;top:50%;left:calc(50% - 1.75em);width:3.5em;
        display:flex;flex-direction:column;align-items:center;pointer-events:none;">
      <div style="font-family:Bravura;font-size:3.5em;line-height:1;">\uE0A2</div>
      <div style="font-size:0.8em;font-weight:bold;margin-top:-0.3em;"></div>
    </div>`);

    delay(1, async() => {
      if(this.closed) return;
      let self = this;
      let [actx] = Actx.get();
      this.yin = new Yin((arg) => {
        if (!self.pitchButton.firstElementChild.classList.contains("Piano__button-active")) {
          self.marker.remove();
          return;
        }
        let key = arg.freq > 0 ? dataIndex("midi",self.elm)["" + arg.midi] : null;
        if(key) {
          let isBlack = [1,3,6,8,10].includes(arg.midi % 12);
          this.marker.style.color = isBlack ? "#ffffff" : "#000000";
          this.marker.style.textShadow = isBlack ? "0 0 2px #000000, 0 0 4px #000000" : "none";
          this.marker.style.top = isBlack ? "30%" : "50%";
          this.marker.style.opacity = 0.5 + (arg.confidence || 0.3) * 0.5;
          this.marker.children[1].innerText = arg.cents;
          key.append(self.marker);
          // Bring the key into view, once the same one is heard twice running (so a
          // stray reading doesn't throw the keys about)
          if (arg.midi == this.heardMidi) this.showKey(key);
          this.heardMidi = arg.midi;
        } else {
          this.marker.style.color = "#808080";
          this.marker.style.opacity = "0.3";
        }
      });
      try {
        await this.yin.init(actx);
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
      let keyElm = this.keyboard.querySelector(`[data-sample="${tag}"]`);
      if (keyElm) keyElm.classList.remove("pressed");

      let note = this.activeNotes.get(tag);
      if(note && (force || !(this.sustaining || this.tuning)))  {
        note.envelope.gain.setTargetAtTime(0, actx.currentTime, 0.015);
        this.activeNotes.delete(tag);
        schedule(100, () => note.source.stop());
      }
    }

    listen([this.pedalUpButton, this.repeatButton], ["pointerdown","spacebar"], (e)=> {
       this.activeNotes.forEach((note, tag) => noteOff(tag, true));
       this.repeater.cancel();
       this.damper.cancel();
       this.looper.cancel();
    });


    let noteOn = (midiOffset) => {
      let [midiNum, centsOffset] = midiOffset.split("/");
      let piano = this.cell.stash.timbre == "piano";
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
      else
        source = new OscillatorNode(actx, {
          frequency: 440 * (2 ** ((midiNum - 69) / 12)),
          type: "sine",
        });

      // Adjust source frequency for value of a4 and temperament.
      // For our sampled piano, we use 4 samples per octave, not 12, so
      // one midiNumber is used for 3 piano keys. The centsOffset value indicates how
      // much extra to tune/detune the sample to get the correct pitch.
      let midi0 = midiNum % 12; // midiNum in lowest octave

      source.detune.value = parseInt(centsOffset) + this.cell.stash.a4 
          + this.temperaments[this.cell.stash.temperament][midi0] - midi0 * 100;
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
          envelope.gain.setTargetAtTime(1.0, now, 0.005);
          envelope.gain.setTargetAtTime(0.0, now + 1.0, 3.0);
          let noteSource = source;
          schedule(12000, () => {
            let currentNote = this.activeNotes.get(midiOffset);
            if (currentNote && currentNote.source === noteSource) {
              noteOff(midiOffset, true);
            }
          });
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
    // build the options tabview
    let optionsView = new TabView(this.panel, "Size", "Pitch", "Temperament", "Timbre");
    let elm = optionsView.elm;
    elm.classList.add("Piano__options");
    this.options.replace(elm);
    this.options = elm;

    // options panel is draggable by its frame left/right, with fling to close.
    optionsView.frame.style.marginTop = 0;
    optionsView.draggable = false; // defeat default l-r sash dragging of tabs
    this.panel.listeners.push(
      listen(optionsView.sash, "pointerdown", (e) => {
        optionsView.sash.classList.add("Panel__header-selected");
        let offsetX = e.clientX - optionsView.frame.offsetLeft;
        let limit = this.body.offsetWidth - optionsView.frame.offsetWidth;
        let drag = new Drag(e) ;
        let mv = listen(optionsView.frame, "pointermove", (emv) => {
          drag.mv(emv) ;
          if(drag.moved) {
            if(emv.movementX) optionsView.sash.setPointerCapture(e.pointerId);
            optionsView.frame.style.left = clamp(emv.clientX - offsetX, 0, limit) + "px";
            e.emv = emv;
          }
        });
        listen(optionsView.sash, "pointerup", (eup) => {
          drag.up(eup) ;
          if(!drag.lift && !drag.jab && drag.vXY > 0.75) {
            hide(elm, this.optionsButton);
            delay(10, () => this.optionsButton.firstElementChild.classList.remove("Piano__button-active"));
          }
          optionsView.sash.classList.remove("Panel__header-selected");
          unlisten(mv)},
        {once:true});
    }));

    let option = (tag, optText, prefix=" ", url=null, urlText="") => {
      // Used to format a tab's options: a function avoids tedious repetition
      let txt1 =`<div ${tag} class="Piano__options__option">&nbsp;${optText}<span style="position:absolute;left:18em;">${prefix}`;
      // link texts name external pages, so they're never translated
      let txt2 = url ? noTranslate(`<a href="https:/\/${url}">${urlText}</a>`) + "</span></div>"
      : "</span></div>";
      return txt1 + txt2
    };

    // Pitch tab
    {
      let tags = dataIndex("tag", helm(`      
        <div data-tag="pitch" class="Piano__options-face">
          <div data-tag="a4" style="width:50em;margin-top:.4em;"></div>
          <div data-tag="options" class="Piano__options__options">
            ${option("data-hz=\"415\"", noTranslate("A = 415 Hz"),  "",
             "en.wiktionary.org/wiki/baroque_pitch", "Baroque Pitch")}
            ${option("data-hz=\"430.54\"", noTranslate("A = 430.54 Hz"), "",
              "en.wikipedia.org/wiki/Scientific_pitch","Scientific Pitch")}
            ${option("data-hz=\"432\"", noTranslate("A = 432 Hz"), "",
              "www.youtube.com/watch?v=LjR0WpWwLrE","Verdi's A")}
            ${option("data-hz=\"440\"", noTranslate("A = 440 Hz"), "Standard, ",
               "www.iso.org/standard/3601.html", "ISO 16:1975")}
            ${option("data-hz=\"442\"", noTranslate("A = 442 Hz"), noTranslate("New York Philharmonic"))}
            ${option("data-hz=\"443\"", noTranslate("A = 443 Hz"), noTranslate("Berliner Philharmoniker"))}
            ${option("data-hz=\"466\"", noTranslate("A = 466 Hz"), "",
              "boulderbachbeat.wordpress.com/tag/chorton/","Chorton")}
          </div>
        </div>`)
      );

      optionsView.tabs.Pitch.face.append(tags.pitch);

      let a4msg = (tag, cents) => {
        let hz = centsToHz(cents).toFixed(2);
        cents = Math.round(cents);
        hz = parseInt(hz * 100) / 100;
        let inHz = `A4 = ${hz} Hz `;
        let inCents = cents == 0 ? "" :
           cents > 0 ? `(440 Hz + ${cents} cents)`:
                       `(440 Hz - ${-cents} cents)`;
        return noTranslate(inHz + inCents); // Hz and cents are units, never translated
      };

      let optionElms = Object.values(dataIndex("hz", tags.options));

      let a4Group = new SliderGroup(this.cell.stash,
        { a4:
          { // + or - cents offset from 440
            slope: 0.2,
            min: -1200,
            max: 1200,
            msg: a4msg,
            step: 1,
          },
        },
        (e, tag, value) => {
           optionElms.forEach((elm) => elm.classList.remove("Piano__options__option-active"));
        }
      );

      tags.a4.replace(a4Group.elm);

      this.panel.listeners.push(listen(tags.options, "click", (e) => {
        let active = e.target.closest(".Piano__options__option");
        if (!active) return;
        optionElms.forEach((elm) => elm.classList.remove("Piano__options__option-active"));
        active.classList.add("Piano__options__option-active");
        this.cell.stash.a4 = hzToCents(active.dataset.hz);
        a4Group.refresh();
      }));

      // establish current pitch
      for(let elm of optionElms) 
        if (elm.dataset.hz == centsToHz(this.cell.stash.a4)) {
           elm.classList.add("Piano__options__option-active");
           break;
      };

    }

    // Temperament tab
    {
      let tags = dataIndex("tag", helm(
        `<div data-tag="temperament" style="padding-top:.8em" class="Piano__options-face">
           <div data-tag="options" class="Piano__options__options">
              ${option("data-temper=\"Equal\"", noTranslate("Equal"),  noTranslate("<sup>12</sup>\u221A2, "), // a formula: translator <font> wrappers inherit the <sup>'s vertical-align and shift the line
                "en.wikipedia.org/wiki/12_equal_temperament", "12-ET")}
              ${option("data-temper=\"Meanquar\"", noTranslate("\u00bc Comma Meantone"), "1523, ",
                 "en.wikipedia.org/wiki/Pietro_Aron", "Pietro Aron")}
              ${option("data-temper=\"Werck3\"", noTranslate("Werckmeister III"), "1691, ",
               "www.hpschd.nu/index.html?nav/nav-4.html&t/welcome.html&https:/\/www.hpschd.nu/tech/tmp/werckmeister.html",
               "Werckmeister III")}
              ${option("data-temper=\"Kirnberger\"", noTranslate("Kirnberger III"), "1779, ",
                "en.wikipedia.org/wiki/Kirnberger_temperament", "Kirnberger Temperament")}
              ${option("data-temper=\"Young\"", noTranslate("Vallotti Young"),"1799, ","en.wikipedia.org/wiki/Young_temperament", "Young Temperament")}
        </div>
      </div>`)
      );


      optionsView.tabs.Temperament.face.append(tags.temperament);
      let optionElms = Object.values(dataIndex("temper", tags.options));

      this.panel.listeners.push(listen(tags.options, "click", (e) => {
        let active = e.target.closest(".Piano__options__option");
        if (!active) return;
        optionElms.forEach((elm) => elm.classList.remove("Piano__options__option-active"));
        active.classList.add("Piano__options__option-active");
        this.cell.stash.temperament = active.dataset.temper;
      }));

      // establish current temperament
      for(let elm of optionElms) 
        if (elm.dataset.temper == this.cell.stash.temperament) {
           elm.classList.add("Piano__options__option-active");
           break;
      };
    }

    //  Timbre tab
    {
      let tags = dataIndex("tag", helm(
        `<div data-tag="timbre" class="Piano__options-face">
           <div data-tag="voices" style="width:50em;padding-bottom:1.5em;"></div>
           <div data-tag="options" class="Piano__options__options">
             ${option("data-timbre=piano","Piano",noTranslate("Yamaha C5") + ", ", "archive.org/details/SalamanderGrandPianoV3","Salamander V3")}
             ${option("data-timbre=sine","Tuning Fork", "Pure Sine Wave, ",
              "www.whipplemuseum.cam.ac.uk/explore-whipple-collections/acoustics/historical-notes-brief-chronicle-tuning-fork",
              "Brief Chronicle")}
          </div>
       </div>`));


      let voicesGroup = new SliderGroup(this.cell.stash,
      { voices:
        { slope: 0.5,
          min: 1,
          max: 16,
          msg: (tag, value) => value == 1 ? "Monophonic": value + " Voices",
          step: 1,
          value: 1,
        } }, (e, tag, value) => {}
      );

      voicesGroup.elm = tags.voices.replace(voicesGroup.elm);
      voicesGroup.elm.style.paddingBottom = ".5em";

      optionsView.tabs.Timbre.face.append(tags.timbre);
      let optionElms = Object.values(dataIndex("timbre", tags.options));

      this.panel.listeners.push(listen(tags.options, "click", (e) => {
        let active = e.target.closest(".Piano__options__option");
        if (!active) return;
        optionElms.forEach((elm) => elm.classList.remove("Piano__options__option-active"));
        active.classList.add("Piano__options__option-active");
        this.cell.stash.timbre = active.dataset.timbre;
      }));

      // establish current timbre
      for(let elm of optionElms) 
        if (elm.dataset.timbre == this.cell.stash.timbre) {
           elm.classList.add("Piano__options__option-active");
           break;
      };
    }

    // Size tab: the Piano's width, and which keys it shows when they don't all fit. Both are
    // counted in white keys, from the lowest: the keys overlap, so a key's share of the
    // keyboard is its width / the number of white keys.
    {
      let tags = dataIndex("tag", helm(
        `<div data-tag="size" style="padding-top:1em" class="Piano__options-face">
           <div data-tag="sliders"></div>
         </div>`));
      optionsView.tabs.Size.face.append(tags.size);

      let whites = [...this.keyboard.querySelectorAll(".Piano__key-white")];
      let keyName = (i) => {
        let midi = Number(whites[i].dataset.midi);
        return noTranslate("C D EF G A B"[midi % 12] + (Math.floor(midi / 12) - 1));
      };
      let size = { width: 0, range: 0 };
      let sizeGroup = new SliderGroup(size, {
          width: { min: 7, max: whites.length, step: .1,
            msg: (tag, value) => `Width: ${Math.round(value)} keys`,
          },
          range: { min: 0, max: 0, step: .1,
            msg: (tag, value) => {
              let first = clamp(Math.round(value), 0, whites.length - 1);
              let last = clamp(Math.round(value + size.width), first + 1, whites.length) - 1;
              return `Keys: ${keyName(first)} \u2013 ${keyName(last)}`;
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
            // ...and so do these settings, if they were dragged (else they're centered)
            let frame = optionsView.frame;
            if (frame.style.left.endsWith("px")) {
              let dx = (parseFloat(getComputedStyle(this.keyboard).left) || 0) - left;
              frame.style.left = clamp(frame.offsetLeft + dx, 0, this.body.offsetWidth - frame.offsetWidth) + "px";
            }
          }
          else this.placeKeyboard(-value * w);
        }
      );
      tags.sliders.replace(sizeGroup.elm);

      // Bring the sliders up to date with the Piano (see placeKeyboard): the width goes from
      // an octave of white keys (about 27.2em: just wider than this panel) to all of them (past the window's edges, if the user wants); the
      // range only moves when the keys are wider than the panel.
      this.syncSize = () => {
        let K = this.keyboard.offsetWidth, W = this.panel.panel.clientWidth, w = K / whites.length;
        if (!w) return; // Not laid out yet.
        Object.assign(sizeGroup.defs.range, { max: Math.max(0, (K - W) / w), disabled: K <= W });
        size.width = W / w;
        size.range = Math.max(0, -(parseFloat(getComputedStyle(this.keyboard).left) || 0) / w);
        sizeGroup.refresh();
      };
    }

    // A list of options that doesn't fit its face scrolls when dragged (no scrollbar is
    // shown). The pointer is captured right away (see TabView), which sends the click to
    // the list: a tap is passed on to the option, or link, under it.
    let lists = [...elm.querySelectorAll(".Piano__options__options")];
    for (let list of lists)
      this.panel.listeners.push(listen(list, "pointerdown", (e) => {
        e.taken = true;
        e.preventDefault(); // no text selection, nor dragging a link away
        list.setPointerCapture(e.pointerId);
        let startY = e.clientY;
        let startTop = list.scrollTop;
        let dragged = false;
        let mv = listen(list, "pointermove", (emv) => {
          let dy = emv.clientY - startY;
          if (Math.abs(dy) > 4) dragged = true;
          if (dragged) list.scrollTop = startTop - dy;
        });
        listen(list, "pointerup", (eup) => {
          unlisten(mv);
          let target = document.elementFromPoint(eup.clientX, eup.clientY);
          if (!dragged && target != list && list.contains(target)) (target.closest("a") ?? target).click();
        }, { once: true });
      }));

    // Each face's current option is scrolled into view when it shows
    this.syncOptions = () => {
      for (let list of lists) {
        let active = list.querySelector(".Piano__options__option-active");
        if (active) list.scrollTop = active.offsetTop - (list.clientHeight - active.offsetHeight) / 2;
      }
      this.syncSize();
    };
    for (let tab of Object.values(optionsView.tabs)) tab.onSelect = () => this.syncOptions();

    optionsView.tabs.Size.select();
    this.optionsView = optionsView;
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
  splitCount = 0;

  constructor(panel) {
    super(panel, ScreenPanel);
  }

  destructor() {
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
    this.panel.listeners.push(
       listen(this.resetArea, ["pointerdown"], () => this.reset()),
       listen(this.crownArea, ["pointerdown"], () => (this.running ? this.stop() : this.start())),
       listen(this.splitArea, ["pointerdown"], () => this.split()));
  }

  animatePusher(pusher) {
    let y = pusher.getAttribute("y");
    pusher.setAttribute("y", `${parseInt(y) + 25}`);
    schedule(500, () => pusher.setAttribute("y", y));
  }

  reset() {
    clearChildren(this.surface);
    this.panel.splits.value = "";
    this.build();
    this.started = false;
    this.running = false;
    this.stopTimeBasis = 0;
    this.splitCount = 0;
    this.panel.cell.stash.state = "Pause";
    this.animatePusher(this.resetPusher);
  }

  split() {
    if (!this.watch) return; // not built yet: see start()
    this.animatePusher(this.splitPusher);
    let split = this.started ? (performance.now() - this.timeBasis) / 1000 : 0;
    let formatNumber = (num) =>
      num.toLocaleString("en-US", {
        minimumIntegerDigits: 2,
        useGrouping: false,
      });

    let hours = formatNumber(Math.floor(split / (60 * 60)));
    let minutes = formatNumber(Math.floor(split / 60) % 60);
    let seconds = formatNumber(split % 60);
    this.panel.splits.value = `${++this.splitCount}. ${hours}:${minutes}:${seconds}\r\n` + this.panel.splits.value;
  }

  start() {
    // The watch svg builds a couple of frames after the Stopwatch is constructed
    // (Surface's constructor defers build()), and the panel's buttons can be tapped
    // before that: ignore them until then. WebKit monkey seeds 1727 and 1773 found this.
    if (!this.watch) return;
    this.animatePusher(this.crownPusher);
    let now = performance.now();
    if (this.started == false) {
      this.timeBasis = now;
      this.stopTimeBasis = now;
      this.hourPointerRotation.beginElement();
      this.minutePointerRotation.beginElement();
      this.secondPointerRotation.beginElement();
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
    // pause indicator at top of metronome
    svg += `<text data-tag="pause" width="4em" style="font-family:Bravura;font-size:100px;fill:var(--body-color);" x="505" y="280" text-anchor="middle">\ue4c0</text>`;
    // bpm (beats/minute) readout on bottom of metronome
    svg += `<text data-tag="bpm" width="4em" style="font-family:Bravura;font-size:60px;fill:var(--body-color);" x="505" y="780" text-anchor="middle">${Math.round(this.tempo)}</text>`;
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
    // this.pause is part of the svg that build() creates once the pattern is known, a moment
    // after the panel opens, and its Play button can be tapped before that.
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
class Review

  Implements an Audio/Visual feedback tool. 

  It has functionality to display an attached camera's output as a "mirror"
  for use a as practice aid.

  It  continuously record the audio/video from the attached camera/microphone,
  and can play back the previous ~60 seconds (configurable) on demand. It
  does this by saving a configurable number of video clips, each of a
  configurablel duration, that it continually prunes. It intentionally
  does not offer functionality to save the recorded clips: it functions
  exculuively as an "instant replay" practice aid.

  If provides a waveform visualization over a waterfall spectrogram.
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
             ---------------------------------
            /       \                 /       \
        video (2)   waveview (2)     scrubber playpause
                   /    \
        spectrogram     waveform
                          \
                      waveformPath
                 
     Notes:
       (1) at any time, only one of viewer and options is visible
       (2) at any time, only one of video and waveview is visible

   */

  elm = helm(`
     <div class="Review">
       <div data-tag="viewer" class="Review__viewer">
         <video crossorigin="anonymous" data-tag="video" class="Review__video Review__video__reflect" autoplay playsinline webkit-playsinline></video>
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
         <div class="Panel__heading Panel__heading-first">Video Direction</div>
         <div data-tag="videoMirrorGroupElm"></div>
         <div class="Panel__heading">Review Length</div>
         <div data-tag="videoReplayGroupElm"></div>
         <div class="Panel__heading">Input Devices</div>
         <div class="Review__devices">
           ${iconSvg("Mike", { class: "Review__deviceIcon" })}<div data-tag="audioSelect"></div>
           ${iconSvg("Video", { class: "Review__deviceIcon" })}<div data-tag="videoSelect"></div>
         </div>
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
        this.waveview.classList.add("hidden");
        this.options.classList.add("hidden");
      }
      else if (tag == "Wave") {
        this.waveview.classList.remove("hidden");
        this.viewer.classList.remove("hidden");
        this.video.classList.add("hidden");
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
      // up to 10 minutes; the curve keeps the short lengths easy to set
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
      // accomodate the video's aspect ratio. The face (the viewer or the options) is
      // never shorter than the options need, though: a wide camera makes a short video,
      // which then sits centered in the taller face.
      let controlsHeight = this.controls.elm.offsetHeight;
      let videoControlsHeight = this.videoControls.offsetHeight ;
      let videoHeight = this.video.offsetHeight;
      let faceHeight = Math.max(videoHeight + videoControlsHeight, this.options.offsetHeight);
      this.video.style.marginTop = this.waveview.style.top = pxToEm((faceHeight - videoHeight - videoControlsHeight) / 2, this.panel.elm);
      this.waveview.style.height = pxToEm(videoHeight, this.panel.elm);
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


