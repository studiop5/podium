// YIN pitch detection, in two parts kept in this one file, so that the build embeds a single
// script (see Yin.initAux, which loads it as both):
// - In an AudioWorklet, on the audio rendering thread, it only collects the microphone's samples
//   into windows of 4096 (each overlapping the last by half), and posts each window on. A
//   worklet's process() must finish within its block of 128 samples, about 2.7ms, or the audio
//   output glitches: no analysis happens there.
// - In a Web Worker, an ordinary background thread with no deadline, it runs the YIN analysis
//   on each window, and posts the frequency it finds, or silence.
// The analysis used to be C compiled to WebAssembly with emcc (src/yin-wasm.c); it is plain JS
// now, ported from that C, so the build needs no toolchain. The port is faithful: same search,
// same thresholds, with float64 instead of float32 for a little more precision.

// YIN pitch detector with silence detection and confidence, ported from yin-wasm.c's yinf0.
// x is the window of samples (a Float32Array, modified in place as the C version did: it
// removes the DC bias). Returns [frequency, confidence]: a frequency of 0 means the signal is
// too quiet to judge; confidence is the aperiodicity at the chosen lag, lower is better.
function yinf0(x, N, sr, minThreshold) {
  let confidence = 1.0;
  if (N < 4 || sr <= 0) return [0.0, confidence];

  // Keep every comparison x[j + lag] inside the supplied input buffer.
  // Reserve at least half the buffer for the comparison window.
  // (The C version's int divisions truncate, as Math.trunc does here.)
  let min = Math.trunc(sr / 1500), max = Math.trunc(sr / 40);
  if (min < 1) min = 1;
  if (max > Math.trunc(N / 2)) max = Math.trunc(N / 2);
  if (max < min) return [0.0, confidence];
  let W = Math.trunc(sr / 20);
  if (W > N - max) W = N - max;
  if (W < 1) return [0.0, confidence];

  let i, j, k, lag = -1;
  let sum = 0.0;
  let sumSquares = 0.0;

  // Calculate RMS from the raw input buffer
  for (i = 0; i < N; i++) {
    sumSquares += x[i] * x[i];
  }
  let rms = Math.sqrt(sumSquares / N);

  // Check if signal is too weak
  if (!Number.isFinite(rms) || rms <= 0.0 || rms < minThreshold) {
    return [0.0, confidence]; // Silence indicator
  }

  // Remove DC bias
  let mean = 0.0;
  for (i = 0; i < N; i++) {
    mean += x[i];
  }
  mean /= N;
  for (i = 0; i < N; i++) {
    x[i] -= mean;
  }

  // YIN algorithm variables. Lag max is included in the loops below.
  const t = 0.10;
  const d = new Float64Array(max + 1), dp = new Float64Array(max + 1);

  // YIN difference function
  for (i = 0; i <= max; i++) {
    sum = 0.0;
    for (j = 0, k = i; j < W; ) {
      const dx = x[j++] - x[k++];
      sum += dx * dx;
    }
    d[i] = sum;
  }

  // Cumulative mean normalized difference
  dp[0] = 1.0;
  sum = 0.0;
  for (i = 1; i <= max; i++) {
    sum += d[i];
    dp[i] = sum > 0.0 ? d[i] / (sum / i) : 1.0;
  }

  // Find first dip below threshold, then walk to local minimum
  for (i = min; i <= max; i++) {
    if (dp[i] < t) {
      // Found first value below threshold, now find local minimum
      lag = i;
      while (i + 1 < max && dp[i + 1] < dp[i]) {
        i++;
        lag = i;
      }
      break;
    }
  }
  // If no value below threshold, use absolute minimum
  if (lag === -1) {
    for (i = min, lag = min; i <= max; i++) {
      if (dp[i] < dp[lag]) lag = i;
    }
  }

  // Confidence (aperiodicity) at the chosen lag - lower is better
  confidence = dp[lag];

  // Parabolic interpolation around tau for sub-sample accuracy
  let tauRefined;
  if (lag > 0 && lag < max) {
    const s0 = dp[lag - 1], s1 = dp[lag], s2 = dp[lag + 1];
    // Parabolic interpolation to find fractional tau
    const denominator = 2.0 * (2.0 * s1 - s2 - s0);
    let delta = denominator !== 0.0 ? (s2 - s0) / denominator : 0.0;
    // A boundary candidate need not be a local minimum; do not extrapolate.
    if (!Number.isFinite(delta) || Math.abs(delta) > 0.5) delta = 0.0;
    tauRefined = lag + delta;
  } else {
    tauRefined = lag;
  }

  // Return the YIN frequency (parabolic interpolation already applied)
  return [sr / tauRefined, confidence];
}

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
  let sampleRate = 44100, latest = null, scheduled = false;
  let minSignalThreshold = 0.005; // Raised to avoid detecting background noise
  postMessage({ ready: true }); // nothing to load any more: the analysis is right here

  let analyse = (window) => {
    let [freq, confidence] = yinf0(window, window.length, sampleRate, minSignalThreshold);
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
