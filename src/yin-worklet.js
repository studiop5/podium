// YIN pitch detection, in two parts kept in this one file, so that the build embeds a single
// script (see Yin.initAux, which loads it as both):
// - In an AudioWorklet, on the audio rendering thread, it only collects the microphone's samples
//   into windows of 4096 (each overlapping the last by half), and posts each window on. A
//   worklet's process() must finish within its block of 128 samples, about 2.7ms, or the audio
//   output glitches: no analysis happens there.
// - In a Web Worker, an ordinary background thread with no deadline, it runs the YIN analysis
//   (WebAssembly, see yin-wasm.c) on each window, and posts the frequency it finds, or silence.
let WASM_BASE64;
// #include build/yin-wasm.b64 as WASM_BASE64

if (typeof AudioWorkletProcessor != "undefined") {
  class YinCollector extends AudioWorkletProcessor {
    constructor() {
      super();
      this.stopped = false;
      this.bufferSize = 4096;
      this.buffer = new Float32Array(this.bufferSize);
      this.bufferIndex = 0;
      this.out = null; // the port the windows go to: the Worker's (see Yin.initAux)
      this.port.onmessage = (e) => {
        if (e.data.stop) {
          this.stopped = true;
          this.port.onmessage = null;
          this.out?.close();
          this.out = this.buffer = null;
          return;
        }
        if (e.data.port) this.out = e.data.port;
      };
    }

    process(inputs) {
      if (this.stopped) {
        this.port.postMessage({ stopped: true });
        return false;
      }
      let input = inputs[0][0];
      if (!input || !this.out) return true;
      for (let i = 0; i < input.length; i++) {
        this.buffer[this.bufferIndex++] = input[i];
        if (this.bufferIndex >= this.bufferSize) {
          let window = this.buffer.slice(); // a copy, handed over (transferred) to the Worker
          this.out.postMessage(window, [window.buffer]);
          // the next window overlaps this one by half, for smoother detection
          this.buffer.copyWithin(0, this.bufferSize / 2);
          this.bufferIndex = this.bufferSize / 2;
        }
      }
      return true;
    }
  }
  registerProcessor('yin', YinCollector);
}
else {
  let wasm = null, sampleRate = 44100, latest = null, scheduled = false;
  let minSignalThreshold = 0.005; // Raised to avoid detecting background noise
  WebAssembly.instantiate(Uint8Array.from(atob(WASM_BASE64), (c) => c.charCodeAt(0)), {}).then((w) => {
    wasm = w.instance;
    postMessage({ ready: true });
  });

  let analyse = (window) => {
    if (!wasm) return;
    let n = window.length, memory = new Float32Array(wasm.exports.memory.buffer);
    memory.set(window, 0);
    // yinf0 returns the frequency, and writes its confidence just after the window
    let freq = wasm.exports.yinf0(0, n, sampleRate, minSignalThreshold, n * 4);
    let confidence = memory[n];
    if (freq === 0) postMessage({ silence: true }); // too quiet
    else if (freq > 40 && freq < 2000 && confidence < 0.3) postMessage({ frequency: freq, confidence });
    else if (confidence >= 0.3) postMessage({ silence: true }); // too aperiodic to trust
  };

  // From the page: the sample rate, and the port the windows arrive on. Should the analysis fall
  // behind, only the latest window is analysed: readings never lag.
  onmessage = (e) => {
    sampleRate = e.data.sampleRate;
    e.data.port.onmessage = (m) => {
      latest = m.data;
      if (scheduled) return;
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        let window = latest;
        latest = null;
        if (window) analyse(window);
      });
    };
  };
}
