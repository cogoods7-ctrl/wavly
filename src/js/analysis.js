/* Wavly — music analysis: tempo/beat/8-count detection, phrase features, smart length planning */
(function () {
'use strict';
const D = window.DSP, SR = D.SR;
const A = {};
const HOP = 512;
const FPS = SR / HOP;

// Onset strength envelope (multi-band energy flux)
A.onsets = function (buf) {
  const mono = D.mono(buf);
  const bands = [
    D.biquadArr(D.biquadArr(mono, D.biquadCoefs('lowpass', 180, 0.707)), D.biquadCoefs('lowpass', 180, 0.707)),
    D.biquadArr(D.biquadArr(mono, D.biquadCoefs('highpass', 200, 0.707)), D.biquadCoefs('lowpass', 2000, 0.707)),
    D.biquadArr(mono, D.biquadCoefs('highpass', 2500, 0.707))
  ];
  const nf = Math.floor(mono.length / HOP);
  const env = new Float32Array(nf), low = new Float32Array(nf);
  const prev = [0, 0, 0];
  const weights = [1.0, 0.8, 0.6];
  for (let f = 0; f < nf; f++) {
    let total = 0;
    for (let b = 0; b < 3; b++) {
      const x = bands[b]; let e = 0;
      for (let i = f * HOP; i < (f + 1) * HOP; i++) e += x[i] * x[i];
      const le = Math.log(1e-7 + e);
      const d = f ? Math.max(0, le - prev[b]) : 0;
      prev[b] = le;
      total += d * weights[b];
      if (b === 0) low[f] = d;
    }
    env[f] = total;
  }
  // remove local mean, half-wave rectify
  const w = Math.round(FPS * 0.4);
  const out = new Float32Array(nf), lowOut = new Float32Array(nf);
  let acc = 0, accL = 0;
  const cs = new Float64Array(nf + 1), csl = new Float64Array(nf + 1);
  for (let i = 0; i < nf; i++) { cs[i + 1] = cs[i] + env[i]; csl[i + 1] = csl[i] + low[i]; }
  for (let i = 0; i < nf; i++) {
    const a = Math.max(0, i - w), b = Math.min(nf, i + w + 1);
    acc = (cs[b] - cs[a]) / (b - a); accL = (csl[b] - csl[a]) / (b - a);
    out[i] = Math.max(0, env[i] - acc);
    lowOut[i] = Math.max(0, low[i] - accL);
  }
  return { env: out, low: lowOut, fps: FPS };
};

function interp(a, x) { const i = Math.floor(x), f = x - i; if (i < 0 || i + 1 >= a.length) return 0; return a[i] * (1 - f) + a[i + 1] * f; }

// Detect tempo, beat grid, and where count "1" (of an 8-count) falls
A.detectBeats = async function (buf) {
  if (buf.duration < 6) return null;
  const { env, low } = A.onsets(buf);
  await D.tick();
  const nf = env.length;
  const minLag = Math.floor(FPS * 60 / 200), maxLag = Math.ceil(FPS * 60 / 60);
  const ac = new Float32Array(maxLag * 2 + 2);
  for (let lag = minLag; lag <= Math.min(maxLag * 2 + 1, nf - 1); lag++) {
    let s = 0; for (let i = 0; i + lag < nf; i++) s += env[i] * env[i + lag];
    ac[lag] = s / (nf - lag);
  }
  let bestLag = 0, bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = 60 * FPS / lag;
    const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 118) / 0.9, 2));
    const s = (ac[lag] + 0.5 * (ac[lag * 2] || 0) + 0.25 * (ac[Math.round(lag / 2)] || 0)) * w;
    if (s > bestScore) { bestScore = s; bestLag = lag; }
  }
  if (!bestLag) return null;
  // fine search for exact period and phase via comb filtering
  let best = { score: -1, P: bestLag, phi: 0 };
  for (let P = bestLag - 1.5; P <= bestLag + 1.5; P += 0.02) {
    const nb = Math.floor((nf - 1) / P);
    for (let phi = 0; phi < P; phi += 1) {
      let s = 0;
      for (let k = 0; k < nb; k++) s += interp(env, phi + k * P);
      if (s > best.score) best = { score: s, P, phi };
    }
  }
  await D.tick();
  // refine phase to sub-frame
  for (let phi = best.phi - 1; phi <= best.phi + 1; phi += 0.1) {
    const nb = Math.floor((nf - 1) / best.P); let s = 0;
    for (let k = 0; k < nb; k++) s += interp(env, phi + k * best.P);
    if (s > best.score) best = { score: s, P: best.P, phi };
  }
  // confidence: peakiness of comb sum vs average
  let mean = 0; for (let i = 0; i < nf; i++) mean += env[i]; mean /= nf;
  const nb = Math.floor((nf - 1) / best.P);
  const conf = Math.min(1, (best.score / Math.max(1, nb)) / (mean * 3 + 1e-9));
  const period = best.P / FPS;
  let first = best.phi / FPS;
  while (first - period >= 0) first -= period;
  const bpm = 60 / period;
  const beats = [];
  for (let t = first; t < buf.duration; t += period) beats.push(t);
  // find count "1": strongest low-end every 4 beats, then the 8-count phase from phrase changes
  const score4 = [0, 0, 0, 0];
  beats.forEach((t, k) => { const f = t * FPS; score4[k % 4] += interp(low, f) + 0.5 * interp(low, f + 1); });
  const ph4 = score4.indexOf(Math.max(...score4));
  // novelty between 8-beat windows for phase ph4 vs ph4+4
  const feat = A.blockFeatures(buf, beats.filter((_, k) => k % 4 === ph4));
  let nov = [0, 0];
  for (let i = 1; i < feat.length - 1; i++) nov[i % 2] += A.dist(feat[i - 1], feat[i]);
  // block i starts at beat index ph4 + 4i; even blocks => phase ph4, odd => ph4+4
  const origin = (nov[0] >= nov[1] ? ph4 : ph4 + 4) % 8;
  return { bpm: Math.round(bpm * 100) / 100, period, first, origin, confidence: conf, count: beats.length };
};

A.beatTimes = function (beat, dur) {
  if (!beat) return [];
  const out = [];
  for (let t = beat.first, k = 0; t < dur + 1e-6; t += beat.period, k++) out.push({ t, k, count: ((k - beat.origin) % 8 + 8) % 8 + 1 });
  return out;
};

// Spectral features for blocks between given boundary times
A.blockFeatures = function (buf, bounds) {
  const mono = D.mono(buf);
  const N = 1024, nb = 14;
  const edges = []; for (let i = 0; i <= nb; i++) edges.push(Math.round(2 * Math.pow(2, i * Math.log2(N / 2 / 2) / nb)));
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const feats = [];
  for (let b = 0; b + 1 < bounds.length; b++) {
    const s = Math.round(bounds[b] * SR), e = Math.round(bounds[b + 1] * SR);
    const v = new Float32Array(nb + 1); let frames = 0;
    for (let p = s; p + N <= e; p += 4096) {
      const re = new Float32Array(N), im = new Float32Array(N);
      for (let i = 0; i < N; i++) re[i] = mono[p + i] * win[i];
      D.fft(re, im);
      for (let k = 0; k < nb; k++) {
        let en = 0; for (let j = edges[k]; j < edges[k + 1]; j++) en += re[j] * re[j] + im[j] * im[j];
        v[k] += Math.log(1e-6 + en);
      }
      frames++;
    }
    if (frames) for (let k = 0; k < nb; k++) v[k] /= frames;
    let rms = 0; for (let i = s; i < e; i++) rms += mono[i] * mono[i];
    v[nb] = 10 * Math.log10(rms / Math.max(1, e - s) + 1e-9) * 0.5;
    feats.push(v);
  }
  // z-normalize each dim across blocks
  if (feats.length > 2) {
    for (let k = 0; k <= nb; k++) {
      let m = 0; feats.forEach(f => m += f[k]); m /= feats.length;
      let sd = 0; feats.forEach(f => sd += (f[k] - m) ** 2); sd = Math.sqrt(sd / feats.length) || 1;
      feats.forEach(f => f[k] = (f[k] - m) / sd);
    }
  }
  return feats;
};
A.dist = function (a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s / a.length); };

/* Plan how to reach a target length musically.
   Returns { segments:[[start,end],...], fadeOut: sec|0, length, method, notes:[] } */
A.planLength = async function (buf, beat, target) {
  const Ddur = buf.duration;
  const res = { segments: [[0, Ddur]], fadeOut: 0, length: Ddur, method: 'none', cuts: [] };
  if (Math.abs(Ddur - target) < 0.05) return res;
  const fallbackFade = () => {
    const fd = Math.min(6, Math.max(2.5, target * 0.04));
    return { segments: [[0, target]], fadeOut: fd, length: target, method: 'fade', cuts: [] };
  };
  if (!beat || beat.confidence < 0.15) {
    if (target < Ddur) return fallbackFade();
    return { ...res, method: 'cannot-extend' };
  }
  // 8-count boundaries ("1" counts)
  const beats = A.beatTimes(beat, Ddur);
  const B = beats.filter(b => b.count === 1).map(b => Math.max(0, b.t - 0.012));
  if (B.length < 6) return target < Ddur ? fallbackFade() : { ...res, method: 'cannot-extend' };
  const bounds = [...B];
  const F = A.blockFeatures(buf, bounds.concat([Ddur]));
  await D.tick();
  // normalise distances by typical neighbour change
  let nd = 0; for (let i = 1; i < F.length; i++) nd += A.dist(F[i - 1], F[i]); nd = nd / Math.max(1, F.length - 1) || 1;
  const d = (i, j) => (i < 0 || j < 0 || i >= F.length || j >= F.length) ? 3 : A.dist(F[i], F[j]) / nd;
  const blockDur = beat.period * 8;
  const m = B.length; // boundary indices 0..m-1 ; block i = [B[i], B[i+1])
  const protectHead = 2, protectTail = 2;
  // jump from boundary i to boundary j (i != j): plays up to B[i] then resumes at B[j]
  // cost: block before B[i] should resemble block before B[j]; block after B[j] should resemble block after B[i]
  const jumpCost = (i, j) => d(i - 1, j - 1) + d(i, j);
  const cands = [];
  if (target < Ddur) {
    const need = Ddur - target;
    const slack = blockDur * 2.1;
    const singles = [];
    for (let i = protectHead; i < m - protectTail; i++) {
      for (let j = i + 1; j <= m - protectTail; j++) {
        const removed = B[j] - B[i];
        const c = jumpCost(i, j) + (B[i] < Ddur * 0.15 ? 0.35 : 0);
        singles.push({ i, j, removed, c });
        if (removed >= need && removed <= need + slack) {
          cands.push({ jumps: [[i, j]], removed, score: c + 1.1 * (removed - need) / blockDur, ending: true });
        }
      }
    }
    singles.sort((a, b) => a.c - b.c);
    const top = singles.slice(0, 450);
    for (let a = 0; a < top.length; a++) for (let b = a + 1; b < top.length; b++) {
      const x = top[a].i < top[b].i ? top[a] : top[b], y = x === top[a] ? top[b] : top[a];
      if (x.j > y.i) continue; // overlapping
      const removed = x.removed + y.removed;
      if (removed >= need && removed <= need + slack) cands.push({ jumps: [[x.i, x.j], [y.i, y.j]], removed, score: x.c + y.c + 0.35 + 1.1 * (removed - need) / blockDur, ending: true });
    }
    // fade-out ending (lose the real ending)
    let fs = 0; for (let k = 0; k < m; k++) if (B[k] <= target - 3) fs = B[k];
    const fd = Math.max(3, Math.min(10, target - fs));
    cands.push({ jumps: [], removed: need, score: 2.2, ending: false, fadeStart: target - fd, fadeDur: fd });
  } else {
    // extend: jump backwards (repeat a section)
    const need = target - Ddur;
    const slack = blockDur * 2.1;
    for (let j = protectHead; j < m - protectTail; j++) {
      for (let i = j + 1; i < m - protectTail + 1; i++) { // at B[i] jump back to B[j]
        const added = B[i] - B[j];
        if (added >= need - slack && added <= need) cands.push({ jumps: [[i, j]], removed: -added, score: jumpCost(i, j) + 1.1 * (need - added) / blockDur, ending: true });
      }
    }
    if (!cands.length) return { ...res, method: 'cannot-extend' };
  }
  cands.sort((a, b) => a.score - b.score);
  const best = cands[0];
  if (!best.jumps.length && best.fadeStart != null) {
    return { segments: [[0, target]], fadeOut: best.fadeDur, length: target, method: 'fade', cuts: [], score: best.score };
  }
  // build segments from jumps
  const segs = [];
  let cur = 0;
  const jumps = best.jumps.slice().sort((a, b) => a[0] - b[0]);
  if (target < Ddur) {
    for (const [i, j] of jumps) { segs.push([cur, B[i]]); cur = B[j]; }
    segs.push([cur, Ddur]);
  } else {
    const [i, j] = jumps[0];
    segs.push([0, B[i]], [B[j], Ddur]);
  }
  const length = segs.reduce((s, [a, b]) => s + (b - a), 0);
  let acc = 0; const cuts = [];
  for (let k = 0; k < segs.length - 1; k++) { acc += segs[k][1] - segs[k][0]; cuts.push(acc); }
  return { segments: segs, fadeOut: 0, length, method: target < Ddur ? 'phrase-cut' : 'phrase-repeat', cuts, score: best.score, removedSecs: segs.length };
};

window.Analysis = A;
})();
