// YIN pitch detection, in two parts kept in this one file, so that the build embeds a single
// script (see Yin.initAux, which loads it as both):
// - In an AudioWorklet, on the audio rendering thread, it only collects the microphone's samples
//   into windows of about 85ms (4096 samples at 48kHz, each overlapping the last by half), and
//   posts each window on. A worklet's process() must finish within its block of 128 samples,
//   about 2.7ms, or the audio output glitches: no analysis happens there.
// - In a Web Worker, an ordinary background thread with no deadline, it runs the YIN analysis
//   (see yinf0 below) on each window, and posts the frequency it finds, or silence.

if (typeof AudioWorkletProcessor != "undefined") {
  class YinCollector extends AudioWorkletProcessor {
    constructor() {
      super();
      this.stopped = false;
      // A window of 4096 samples up to 48kHz, and twice or four times that at higher sample rates
      // (sampleRate is the worklet's global), so that a window always lasts about as long. At
      // 96kHz, 4096 samples last only 43ms, too short to hold two periods of the lowest notes.
      this.bufferSize = 4096 * Math.max(1, Math.round(sampleRate / 48000));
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
  // Work arrays for yinf0, made once and grown if a window is ever longer than they are.
  let re, im, twr, twi, sq, d, dp, twM = 0;
  let grow = (M, N) => {
    if (re?.length >= M && d.length > N) return;
    re = new Float64Array(M); im = new Float64Array(M);
    twr = new Float64Array(M); twi = new Float64Array(M);
    sq = new Float64Array(M + 1); d = new Float64Array(N + 1); dp = new Float64Array(N + 1);
    twM = 0;
  };

  // A fast Fourier transform, in place, of the complex signal re + i·im, of length M (a power of
  // two): the iterative radix-2 form. With @inverse it transforms back, unscaled (the result is
  // M times the signal). The twiddle factors (the M-th roots of unity each stage multiplies by)
  // are made once per M, and kept stage by stage: the stage whose butterflies span "half" keeps
  // its factors at [half, 2*half), so each stage reads them in order.
  let fft = (M, inverse) => {
    if (twM != M) {
      for (let half = 1; half < M; half *= 2)
        for (let k = 0; k < half; k++) {
          twr[half + k] = Math.cos(-Math.PI * k / half);
          twi[half + k] = Math.sin(-Math.PI * k / half);
        }
      twM = M;
    }
    // Put the samples in bit-reversed order, which lets each stage work in place.
    for (let i = 1, j = 0; i < M; i++) {
      let bit = M >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    let sign = inverse ? -1 : 1; // the inverse uses the conjugate factors
    for (let half = 1; half < M; half *= 2) {
      for (let start = 0; start < M; start += 2 * half) {
        for (let k = 0; k < half; k++) {
          let a = start + k, b = a + half;
          let cr = twr[half + k], ci = sign * twi[half + k];
          let tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  };

  // YIN (de Cheveigné and Kawahara, 2002) finds the pitch of the window @x (@N samples, at @sr
  // samples a second): the lag, or period, at which the window best matches itself shifted.
  // @return { freq, confidence, edge }: freq is 0 if the window is too quiet; confidence is YIN's
  // "aperiodicity", where lower is surer; edge is true if the period found lies at the edge of the
  // search, where it can't be trusted (see below).
  // @x is changed: its DC bias (its average) is removed.
  let yinf0 = (x, N, sr) => {
    let quiet = { freq: 0, confidence: 1 };
    if (N < 4 || sr <= 0) return quiet;
    // The lags searched, min to max, set the highest and lowest frequencies the search can find.
    // The tuner shows notes as far as an octave beyond its keyboard at each end (see Piano, in
    // tool.js), so from F0 (22Hz) to F7 (2794Hz), and the search must reach as far. A note beyond
    // the search has no period the search can find, and is read as a note it isn't: above, it finds
    // two or three periods instead, and reads an octave or more low (a 1760Hz A6 read as 880Hz, when
    // the search stopped at 1500Hz); below, it reads at the search's edge (a D1 read as 40Hz, when
    // the search stopped there). So the search runs from 5000Hz, above the piano's top C, down as
    // far as the window allows: half its length, about 23Hz at 48kHz, which the worklet keeps at
    // any sample rate. A reading at the edge of the search is rejected (see edge, below). Searching
    // further costs nothing: the FFT finds every lag at once.
    let min = Math.max(1, Math.trunc(sr / 5000)), max = Math.trunc(N / 2);
    if (max < min) return quiet;
    // W, the length of the stretch compared at each lag: 50ms, but never so long that the stretch
    // shifted by the longest lag runs off the end of the window.
    let W = Math.min(Math.trunc(sr / 20), N - max);
    if (W < 1) return quiet;
    let sumSquares = 0, mean = 0;
    for (let i = 0; i < N; i++) sumSquares += x[i] * x[i];
    let rms = Math.sqrt(sumSquares / N);
    if (!isFinite(rms) || rms <= 0 || rms < minSignalThreshold) return quiet;
    for (let i = 0; i < N; i++) mean += x[i];
    mean /= N;
    for (let i = 0; i < N; i++) x[i] -= mean;

    // YIN's difference function: how badly the stretch x[0..W) matches itself shifted by each lag,
    //   d(lag) = sum over j < W of (x[j] - x[j+lag])^2  =  e0 + e(lag) - 2 r(lag),
    // where e0 is the stretch's energy (its sum of squares), e(lag) is the energy of the stretch
    // shifted by lag, and r(lag) = sum over j < W of x[j] x[j+lag] is the cross-correlation. The
    // energies come from one running sum of squares, sq. The cross-correlation for every lag at
    // once comes by FFT, which is what makes this fast: about 20 times faster than summing each
    // lag's squares directly.
    // The FFT must hold W + max samples, so that no lag's comparison wraps around its end.
    let M = 1;
    while (M < W + max) M *= 2;
    grow(M, N);
    // Pack two real signals into one complex FFT: b, the first W + max samples, as the real part,
    // and a, the stretch (the first W), as the imaginary part.
    for (let i = 0; i < M; i++) {
      re[i] = i < W + max ? x[i] : 0;
      im[i] = i < W ? x[i] : 0;
    }
    fft(M, false);
    // Unpack the two spectra, B and A, from the packed one, Z = B + iA, using the conjugate of
    // Z[M-k] at each k, and form conj(A)·B, the spectrum of the cross-correlation, in place. Each of
    // k and M-k needs the other's original value, so the two are done together; P at M-k is the
    // conjugate of P at k, because the cross-correlation is real.
    for (let k = 0; k <= M / 2; k++) {
      let m = (M - k) & (M - 1);
      let zr = re[k], zi = im[k], wr = re[m], wi = -im[m];
      let Br = (zr + wr) / 2, Bi = (zi + wi) / 2, Ar = (zi - wi) / 2, Ai = (wr - zr) / 2;
      let Pr = Ar * Br + Ai * Bi, Pi = Ar * Bi - Ai * Br;
      re[k] = Pr; im[k] = Pi;
      if (m != k) { re[m] = Pr; im[m] = -Pi; }
    }
    fft(M, true); // r(lag) is now re[lag] / M
    sq[0] = 0;
    for (let i = 0; i < W + max; i++) sq[i + 1] = sq[i] + x[i] * x[i];
    for (let lag = 0; lag <= max; lag++) {
      let diff = sq[W] + (sq[lag + W] - sq[lag]) - 2 * re[lag] / M;
      d[lag] = diff > 0 ? diff : 0; // never below 0, whatever the rounding
    }

    // The cumulative mean normalized difference: each lag's difference over the average of those
    // before it. It keeps short lags, where d is small just because little has shifted, from
    // looking like a match.
    dp[0] = 1;
    for (let sum = 0, i = 1; i <= max; i++) {
      sum += d[i];
      dp[i] = sum > 0 ? d[i] / (sum / i) : 1;
    }
    // The period is the first dip below the threshold (from the shortest lag, so that a note's
    // period is found before its multiples), walked down to that dip's lowest point. If there's no
    // such dip, the lowest point of all.
    let threshold = 0.1, lag = -1;
    for (let i = min; i <= max; i++) {
      if (dp[i] < threshold) {
        lag = i;
        while (i + 1 < max && dp[i + 1] < dp[i]) { i++; lag = i; }
        break;
      }
    }
    if (lag == -1) {
      lag = min;
      for (let i = min; i <= max; i++) if (dp[i] < dp[lag]) lag = i;
    }
    // Refine the period between whole samples, by the parabola through the dip and its two
    // neighbours. A dip at the edge of the search need not be a true minimum, so it's never
    // extrapolated more than half a sample.
    let period = lag;
    if (lag > 0 && lag < max) {
      let s0 = dp[lag - 1], s1 = dp[lag], s2 = dp[lag + 1];
      let denominator = 2 * (2 * s1 - s2 - s0);
      let delta = denominator != 0 ? (s2 - s0) / denominator : 0;
      if (!isFinite(delta) || Math.abs(delta) > 0.5) delta = 0;
      period = lag + delta;
    }
    // A period at either edge of the search isn't a true dip, only the lowest point of the part
    // searched: the note's own period lies beyond the edge, and this is a fold of it.
    let edge = lag <= min || lag >= max - 1;
    return { freq: sr / period, confidence: dp[lag], edge };
  };
  postMessage({ ready: true }); // Nothing to load: the page may revoke the script's blob URL now.

  let analyse = (window) => {
    // Any note found surely is posted: which notes are shown is for the page to decide, from its
    // keyboard (see Piano, in tool.js).
    let { freq, confidence, edge } = yinf0(window, window.length, sampleRate);
    if (freq === 0) postMessage({ silence: true }); // too quiet
    else if (confidence < 0.3 && !edge) postMessage({ frequency: freq, confidence });
    else postMessage({ silence: true }); // too aperiodic to trust, or beyond the search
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
