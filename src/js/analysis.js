/* Wavly — music analysis: beats, counts, song sections, and the smart length planner.
   Runs inside a background worker (see worker.js) so the app never freezes while it thinks. */
(function () {
'use strict';
const D = window.DSP, SR = D.SR;
const A = {};
const HOP = 512, FPS = SR / HOP;

// ---------- small maths ----------
const mean = a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / Math.max(1, a.length); };
const median = a => { const b = Array.from(a).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
function interp(a, x) { const i = Math.floor(x), f = x - i; if (i < 0 || i + 1 >= a.length) return 0; return a[i] * (1 - f) + a[i + 1] * f; }
function peakNear(a, x) { const i = Math.round(x); let m = 0; for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < a.length && a[k] > m) m = a[k]; return m; }

// ---------- onset strength ----------
A.onsets = function (buf) {
  const mono = D.mono(buf);
  const lp = D.biquadCoefs('lowpass', 180, 0.707), hp = D.biquadCoefs('highpass', 200, 0.707), lp2 = D.biquadCoefs('lowpass', 2000, 0.707);
  const bands = [
    D.biquadArr(D.biquadArr(mono, lp), lp),
    D.biquadArr(D.biquadArr(mono, hp), lp2),
    D.biquadArr(mono, D.biquadCoefs('highpass', 2500, 0.707))
  ];
  const nf = Math.floor(mono.length / HOP);
  const env = new Float32Array(nf), low = new Float32Array(nf);
  const prev = [0, 0, 0], w = [1, 0.8, 0.6];
  // the noise floor follows the song's own level, so quiet recordings work like loud ones
  let tot = 0; for (let i = 0; i < mono.length; i += 5) tot += mono[i] * mono[i];
  const floor = Math.max(1e-7, tot / (mono.length / 5) * HOP * 1e-3);
  for (let f = 0; f < nf; f++) {
    let total = 0;
    for (let b = 0; b < 3; b++) {
      const x = bands[b]; let e = 0;
      for (let i = f * HOP, n = i + HOP; i < n; i++) e += x[i] * x[i];
      const le = Math.log(floor + e), d = f ? Math.max(0, le - prev[b]) : 0;
      prev[b] = le; total += d * w[b];
      if (b === 0) low[f] = d;
    }
    env[f] = total;
  }
  const sub = x => {
    const r = Math.round(FPS * 0.4), cs = new Float64Array(nf + 1), o = new Float32Array(nf);
    for (let i = 0; i < nf; i++) cs[i + 1] = cs[i] + x[i];
    for (let i = 0; i < nf; i++) { const a = Math.max(0, i - r), b = Math.min(nf, i + r + 1); o[i] = Math.max(0, x[i] - (cs[b] - cs[a]) / (b - a)); }
    return o;
  };
  return { env: sub(env), low: sub(low) };
};

// ---------- tempo + beat positions ----------
function tempoLag(env) {
  const nf = env.length, minLag = Math.floor(FPS * 60 / 200), maxLag = Math.ceil(FPS * 60 / 56);
  const ac = new Float32Array(maxLag * 4 + 4);
  for (let lag = minLag; lag <= Math.min(maxLag * 4 + 3, nf - 1); lag++) {
    let s = 0; for (let i = 0; i + lag < nf; i++) s += env[i] * env[i + lag];
    ac[lag] = s / (nf - lag);
  }
  const at = l => { l = Math.round(l); return Math.max(ac[l - 1] || 0, ac[l] || 0, ac[l + 1] || 0); };
  let best = 0, bs = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = 60 * FPS / lag, w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 116) / 0.8, 2));
    const s = (ac[lag] + 0.6 * at(lag * 2) + 0.35 * at(lag * 4) + 0.2 * at(lag * 3)) * w;
    if (s > bs) { bs = s; best = lag; }
  }
  return best;
}
function gridFit(env, lag) {
  const nf = env.length;
  const score = (P, phi) => { let s = 0, n = 0; for (let x = phi; x < nf - 1; x += P) { s += interp(env, x); n++; } return s / Math.max(1, n); };
  let best = { s: -1, P: lag, phi: 0 };
  const step = Math.max(0.004, Math.min(0.03, 1.5 * lag / nf));
  for (let P = lag * 0.975; P <= lag * 1.025; P += step) for (let phi = 0; phi < P; phi += 1) { const s = score(P, phi); if (s > best.s) best = { s, P, phi }; }
  const b0 = best;
  for (let dP = -step; dP <= step; dP += step / 4) for (let d = -1; d <= 1; d += 0.1) { const s = score(b0.P + dP, b0.phi + d); if (s > best.s) best = { s, P: b0.P + dP, phi: b0.phi + d }; }
  while (best.phi - best.P >= 0) best.phi -= best.P;
  while (best.phi < 0) best.phi += best.P;
  return best;
}
// follows songs whose tempo drifts (live bands, ballads, orchestral pieces)
function dpBeats(env, lag) {
  const nf = env.length;
  let sd = 0; const m = mean(env); for (let i = 0; i < nf; i++) sd += (env[i] - m) ** 2; sd = Math.sqrt(sd / nf) || 1;
  const ls = new Float32Array(nf);
  for (let i = 0; i < nf; i++) ls[i] = (0.25 * (env[i - 1] || 0) + env[i] + 0.25 * (env[i + 1] || 0)) / sd;
  const C = new Float32Array(nf), B = new Int32Array(nf).fill(-1);
  const lo = Math.round(lag * 0.6), hi = Math.round(lag * 1.6), pen = [];
  for (let t = lo; t <= hi; t++) pen[t] = -60 * Math.pow(Math.log(t / lag), 2);
  for (let i = 0; i < nf; i++) {
    let b = 0, bi = -1;
    for (let t = lo; t <= hi && i - t >= 0; t++) { const v = C[i - t] + pen[t]; if (v > b) { b = v; bi = i - t; } }
    C[i] = ls[i] + b; B[i] = bi;
  }
  let e = nf - 1; for (let i = Math.max(0, nf - hi); i < nf; i++) if (C[i] > C[e]) e = i;
  const out = []; while (e >= 0) { out.push(e); e = B[e]; }
  return out.reverse();
}
A.detectBeats = function (buf) {
  if (buf.duration < 4) return null;
  const { env, low } = A.onsets(buf);
  const lag = tempoLag(env); if (!lag) return null;
  const g = gridFit(env, lag);
  const dp = dpBeats(env, g.P);
  if (dp.length < 6) return null;
  const hit = xs => mean(xs.map(x => peakNear(env, x)));
  const grid = []; for (let x = g.phi; x < env.length; x += g.P) grid.push(x);
  const gs = hit(grid), ds = hit(dp), base = mean(env) || 1e-9;
  let pts, steady = gs >= ds * 0.72;
  if (steady) pts = grid.map(x => x / FPS);
  else {
    // sub-frame, lightly smoothed positions
    pts = dp.map(x => x / FPS);
    pts = pts.map((t, i) => i > 0 && i < pts.length - 1 ? 0.7 * t + 0.15 * (pts[i - 1] + pts[i + 1]) : t);
  }
  const p0 = median(pts.slice(1).map((t, i) => t - pts[i]));
  while (pts[0] - p0 >= 0) pts.unshift(pts[0] - p0);
  while (pts[pts.length - 1] + p0 < buf.duration) pts.push(pts[pts.length - 1] + p0);
  const conf = Math.min(1, Math.max(gs, steady ? 0 : ds) / (base * 4));
  return { t: pts, period: p0, bpm: Math.round(6000 / p0) / 100, steady, confidence: Math.round(conf * 100) / 100, low, env };
};

// ---------- beat-synchronous features ----------
function makeFFT(n) {
  const rev = new Uint32Array(n), cos = new Float32Array(n / 2), sin = new Float32Array(n / 2), bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
  return (re, im) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) {
      const h = len >> 1, st = n / len;
      for (let i = 0; i < n; i += len) for (let k = 0, w = 0; k < h; k++, w += st) {
        const a = i + k, b = a + h, xr = re[b] * cos[w] - im[b] * sin[w], xi = re[b] * sin[w] + im[b] * cos[w];
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  };
}
A.makeFFT = makeFFT;
const NB = 18;
A.beatFeatures = function (buf, t) {
  const mono = D.mono(buf), N = 4096, fft = makeFFT(N);
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const band = new Int8Array(N / 2).fill(-1), pc = new Int8Array(N / 2).fill(-1);
  for (let k = 1; k < N / 2; k++) {
    const f = k * SR / N;
    if (f > 40 && f < 14000) band[k] = Math.min(NB - 1, Math.floor(Math.log2(f / 40) / Math.log2(350) * NB));
    if (f > 60 && f < 2200) pc[k] = ((Math.round(12 * Math.log2(f / 440)) % 12) + 12) % 12;
  }
  const F = [];
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let b = 0; b < t.length; b++) {
    const s = Math.max(0, Math.round(t[b] * SR)), e = b + 1 < t.length ? Math.round(t[b + 1] * SR) : mono.length;
    const v = new Float32Array(NB + 12 + 1);
    let n = 0;
    const span = Math.max(1, e - s), count = Math.min(4, Math.max(2, Math.round(span / 5000)));
    for (let q = 0; q < count; q++) { // two real frames per FFT
      const p = Math.round(s + (q + 0.5) * span / count - N / 2), p2 = p + 700;
      for (let i = 0; i < N; i++) { re[i] = (mono[p + i] || 0) * win[i]; im[i] = (mono[p2 + i] || 0) * win[i]; }
      fft(re, im);
      const E = new Float32Array(NB), C = new Float32Array(12);
      for (let k = 1; k < N / 2; k++) {
        const pw = re[k] * re[k] + im[k] * im[k] + re[N - k] * re[N - k] + im[N - k] * im[N - k];
        if (band[k] >= 0) E[band[k]] += pw;
        if (pc[k] >= 0) C[pc[k]] += Math.sqrt(pw);
      }
      for (let i = 0; i < NB; i++) v[i] += Math.log(1e-3 + E[i]);
      let cm = 1e-6; for (let i = 0; i < 12; i++) cm = Math.max(cm, C[i]);
      for (let i = 0; i < 12; i++) v[NB + i] += C[i] / cm;
      n++;
    }
    let r = 0; for (let i = s; i < e; i += 3) r += mono[i] * mono[i];
    for (let i = 0; i < NB + 12; i++) v[i] /= Math.max(1, n);
    v[NB + 12] = 10 * Math.log10(r / Math.max(1, span / 3) + 1e-7);
    F.push(v);
  }
  // normalise timbre + loudness against the song itself
  const raw = F.map(f => f[NB + 12]);
  for (const i of [...Array(NB).keys(), NB + 12]) {
    const m = mean(F.map(f => f[i])); let sd = Math.sqrt(mean(F.map(f => (f[i] - m) ** 2)));
    sd = Math.max(sd, i < NB ? 0.4 : 1.5);
    F.forEach(f => { f[i] = Math.max(-3, Math.min(3, (f[i] - m) / sd)); });
  }
  return { F, db: raw };
};
function fdist(a, b) {
  let tb = 0, ch = 0;
  for (let i = 0; i < NB; i++) { const d = a[i] - b[i]; tb += d * d; }
  for (let i = NB; i < NB + 12; i++) { const d = a[i] - b[i]; ch += d * d; }
  const l = a[NB + 12] - b[NB + 12];
  return Math.sqrt(tb / NB * 0.8 + ch / 12 * 7 + l * l * 0.35);
}
A.fdist = fdist;

// Which beat is "1"? And is it counted in 8s, or 6s (waltz)?
function countBeats(beat, F) {
  const t = beat.t, n = t.length;
  const lowAt = t.map(x => peakNear(beat.low, x * FPS)), allAt = t.map(x => peakNear(beat.env, x * FPS));
  const change = t.map((_, k) => { if (!k) return 0; let s = 0; for (let i = NB; i < NB + 12; i++) s += (F[k][i] - F[k - 1][i]) ** 2; return Math.sqrt(s); });
  const z = a => { const m = mean(a), s = Math.sqrt(mean(a.map(x => (x - m) ** 2))) || 1; return a.map(x => Math.max(-2, Math.min(3, (x - m) / s))); };
  const lz = z(lowAt), cz = z(change), az = z(allAt);
  const accent = t.map((_, k) => lz[k] + 0.9 * cz[k] + 0.35 * az[k]);
  const per = L => { let s = 0; for (let k = 0; k + L < n; k++) s += accent[k] * accent[k + L]; return s / Math.max(1, n - L); };
  const three = (per(3) + per(6) + per(9)) / 3, four = Math.max((per(4) + per(8)) / 2, (per(2) + per(4) + per(8)) / 3);
  const cyc = n > 30 && three > four * 1.25 && three > 0.12 ? 6 : 8, bar = cyc === 6 ? 3 : 4;
  const phase = Array(bar).fill(0), cnt = Array(bar).fill(0);
  accent.forEach((v, k) => { phase[k % bar] += v; cnt[k % bar]++; });
  const ph = phase.map((v, i) => v / Math.max(1, cnt[i]));
  const p0 = ph.indexOf(Math.max(...ph));
  // long phrases start where the music changes most
  const nov = [0, 0];
  for (let k = p0, i = 0; k < n; k += bar, i++) {
    if (k < bar * 2 || k + bar * 2 > n) continue;
    let d = 0;
    for (let j = 1; j <= bar * 2; j++) d += fdist(F[k - j], F[Math.min(n - 1, k + j - 1)]);
    nov[i % 2] += Math.pow(d / (bar * 2), 2);
  }
  const org = nov[0] >= nov[1] ? p0 : p0 + bar;
  beat.cycle = cyc;
  beat.c = t.map((_, k) => (((k - org) % cyc) + cyc) % cyc + 1);
}

// ---------- sections (intro / verse / chorus / bridge / ending) ----------
function findSections(beat, F, db, dur) {
  const t = beat.t, bar = beat.cycle === 6 ? 3 : 4;
  let k0 = beat.c.indexOf(1); if (k0 < 0) return [];
  while (k0 - bar >= 0) k0 -= bar;
  const bars = []; for (let k = k0; k + bar <= t.length; k += bar) bars.push(k);
  const n = bars.length; if (n < 12) return [];
  const V = bars.map(k => { const v = new Float32Array(NB + 13); for (let j = 0; j < bar; j++) for (let i = 0; i < v.length; i++) v[i] += F[k + j][i] / bar; return v; });
  const S = V.map(a => Float32Array.from(V, b => fdist(a, b)));
  const typ = median(S.flatMap((r, i) => Array.from(r).slice(i + 1))) || 1;
  const nov = new Float32Array(n);
  for (const h of [4, 8]) for (let i = 3; i < n - 2; i++) {
    let cross = 0, self = 0, nc = 0, ns = 0;
    for (let a = 1; a <= h; a++) for (let b = 0; b < h; b++) if (i - a >= 0 && i + b < n) { cross += S[i - a][i + b]; nc++; }
    for (let a = 1; a <= h; a++) for (let b = a + 1; b <= h; b++) { if (i - b >= 0) { self += S[i - a][i - b]; ns++; } if (i + b - 1 < n) { self += S[i + a - 1][i + b - 1]; ns++; } }
    if (nc && ns) nov[i] += (cross / nc - self / ns) / typ;
  }
  const c1 = i => beat.c[bars[i]] === 1;
  const score = Array.from(nov, (v, i) => v * (c1(i) ? 1.15 : 0.8));
  const th = mean(score) + 0.35 * Math.sqrt(mean(score.map(v => (v - mean(score)) ** 2)));
  const cuts = [];
  score.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).forEach(([v, i]) => { if (v > th && i >= 2 && i <= n - 2 && cuts.every(c => Math.abs(c - i) >= 4)) cuts.push(i); });
  cuts.sort((a, b) => a - b);
  const edges = [0, ...cuts, n];
  const segs = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const a = edges[i], b = edges[i + 1], m = new Float32Array(NB + 13);
    for (let k = a; k < b; k++) for (let j = 0; j < m.length; j++) m[j] += V[k][j] / (b - a);
    segs.push({ i0: a, i1: b, m, loud: mean(db.slice(bars[a], b < n ? bars[b] : t.length)), a: i ? t[bars[a]] : 0, b: b < n ? t[bars[b]] : dur });
  }
  // group look-alike parts
  const pair = (x, y) => {
    const L = Math.min(x.i1 - x.i0, y.i1 - y.i0, 8); let d = 0;
    for (let k = 0; k < L; k++) d += S[x.i0 + k][y.i0 + k];
    return (0.5 * fdist(x.m, y.m) * 1.25 + 0.5 * d / L) / typ;
  };
  let groups = segs.map((_, i) => [i]);
  for (;;) {
    let best = [0.72, -1, -1];
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      let s = 0; for (const a of groups[i]) for (const b of groups[j]) s += pair(segs[a], segs[b]);
      s /= groups[i].length * groups[j].length; if (s < best[0]) best = [s, i, j];
    }
    if (best[1] < 0) break;
    groups[best[1]] = groups[best[1]].concat(groups[best[2]]); groups.splice(best[2], 1);
  }
  groups.forEach((g, gi) => g.forEach(i => { segs[i].g = gi; }));
  const N = segs.length, med = median(segs.map(s => s.loud)), size = g => groups[g].length;
  const len = s => s.b - s.a;
  if (N > 2) {
    if (len(segs[0]) < dur * 0.28 && (segs[0].loud < med + 0.5 || size(segs[0].g) === 1)) segs[0].type = 'intro';
    const L = segs[N - 1]; if (len(L) < dur * 0.25 && (L.loud < med + 0.5 || size(L.g) === 1)) L.type = 'ending';
  }
  const rest = segs.filter(s => !s.type), gs = [...new Set(rest.map(s => s.g))];
  const gl = g => mean(rest.filter(s => s.g === g).map(s => s.loud)), gn = g => rest.filter(s => s.g === g).length;
  if (gs.length > 1) {
    const rank = g => gl(g) + (gn(g) > 1 ? 2.2 : 0) + Math.min(3, gn(g)) * 0.4 - (rest[0].g === g ? 0.8 : 0);
    const ch = gs.slice().sort((a, b) => rank(b) - rank(a))[0];
    rest.forEach(s => { if (s.g === ch) s.type = 'chorus'; });
  }
  segs.forEach((s, i) => {
    if (s.type) return;
    const uniq = gn(s.g) === 1, hadChorus = segs.slice(0, i).filter(x => x.type === 'chorus').length;
    s.type = uniq && hadChorus >= 1 && s.a > dur * 0.45 ? 'bridge' : 'verse';
  });
  // join neighbours of the same kind when they are really one part
  const out = [];
  for (const s of segs) {
    const p = out[out.length - 1];
    if (p && p.type === s.type && p.g === s.g && (len(s) < 12 || p.b - p.a < 12)) p.b = s.b; else out.push({ type: s.type, a: s.a, b: s.b, g: s.g });
  }
  return out.map(s => ({ type: s.type, a: +s.a.toFixed(4), b: +s.b.toFixed(4) }));
}

A.analyze = function (buf) {
  const beat = A.detectBeats(buf); if (!beat) return { beat: null, sections: [] };
  const { F, db } = A.beatFeatures(buf, beat.t);
  countBeats(beat, F);
  let sections = []; try { sections = findSections(beat, F, db, buf.duration); } catch (e) { console.warn(e); }
  return { beat: { t: beat.t.map(x => +x.toFixed(4)), c: beat.c, period: beat.period, bpm: beat.bpm, cycle: beat.cycle, steady: beat.steady, confidence: beat.confidence }, sections };
};

// ---------- smart length planner ----------
/* Finds where a song can jump from one moment to a matching moment, so whole phrases can be removed
   (or repeated) without the listener noticing. Returns several different options, best first. */
A.planLength = function (buf, beat, target, opts = {}) {
  const dur = buf.duration, keep = opts.keep || [], sections = opts.sections || [];
  const fadeLen = Math.min(7, Math.max(2.5, target * 0.035));
  const fadePlan = { segs: [[0, target]], fade: fadeLen, length: target, method: 'fade', cost: 1.05 };
  if (!beat || beat.t.length < 24) return target < dur ? [fadePlan] : [];
  const t = beat.t.filter(x => x < dur), c = beat.c, n = t.length, cyc = beat.cycle || 8, half = cyc / 2 + 1;
  const { F } = A.beatFeatures(buf, t);
  const rnd = []; for (let i = 0; i < 600; i++) rnd.push(fdist(F[(i * 7919) % n], F[(i * 104729 + 13) % n]));
  const typ = median(rnd.filter(x => x > 0)) || 1;
  const W = [0.4, 0.5, 0.7, 1, 1.1, 0.9, 0.7, 0.5];
  const edge = i => sections.some(s => Math.abs(s.a - t[i]) < 0.3);
  const memo = new Map();
  const cost = (i, j) => {
    const key = i * n + j; if (memo.has(key)) return memo.get(key);
    let s = 0, w = 0;
    for (let k = 0; k < 8; k++) { const a = i + k - 4, b = j + k - 4; if (a < 0 || b < 0 || a >= n || b >= n) continue; s += W[k] * fdist(F[a], F[b]); w += W[k]; }
    let v = s / w / typ;
    if (c[i] !== c[j]) v += 0.6; else if (c[i] !== 1) v += 0.08;
    if (edge(i) || edge(j)) v -= 0.05;
    memo.set(key, v); return v;
  };
  const pos = []; for (let i = 4; i < n - 4; i++) if (c[i] === 1 || c[i] === half) pos.push(i);
  const lenCost = got => { const d = (got - target) / target; return Math.abs(d) <= 0.03 ? Math.abs(d) * 4 : d > 0 ? 9 : 0.28 + (-d - 0.03) * 11; };
  const cands = [];
  if (target < dur) {
    const need = dur - target, maxRem = need + target * 0.09;
    const blocked = (a, b) => keep.some(([x, y]) => a < y - 0.05 && b > x + 0.05);
    const chor = sections.filter(s => s.type === 'chorus');
    const lost = rem => chor.length && !chor.some(s => rem.reduce((o, [a, b]) => o + Math.max(0, Math.min(b, s.b) - Math.max(a, s.a)), 0) < (s.b - s.a) * 0.4) ? 0.35 : 0;
    const singles = [];
    for (const i of pos) for (const j of pos) {
      const rem = t[j] - t[i]; if (rem < 1.5 || rem > maxRem || blocked(t[i], t[j])) continue;
      let v = cost(i, j); if (t[i] < Math.min(8, dur * 0.05)) v += 0.25; if (dur - t[j] < 5) v += 0.25;
      singles.push({ i, j, rem, v });
      if (rem >= need - target * 0.03) cands.push({ jumps: [[i, j]], got: dur - rem, cost: v + lenCost(dur - rem) + lost([[t[i], t[j]]]) });
    }
    singles.sort((a, b) => a.v - b.v);
    const top = singles.slice(0, 700);
    for (let a = 0; a < top.length; a++) for (let b = a + 1; b < top.length; b++) {
      const x = top[a].i < top[b].i ? top[a] : top[b], y = x === top[a] ? top[b] : top[a];
      if (t[y.i] - t[x.j] < 6) continue;
      const rem = x.rem + y.rem; if (rem < need - target * 0.03 || rem > maxRem) continue;
      cands.push({ jumps: [[x.i, x.j], [y.i, y.j]], got: dur - rem, cost: Math.max(x.v, y.v) * 0.75 + (x.v + y.v) * 0.25 + 0.12 + lenCost(dur - rem) + lost([[t[x.i], t[x.j]], [t[y.i], t[y.j]]]) });
    }
    const endKept = keep.some(([, y]) => y > dur - 0.5);
    if (!endKept) cands.push({ jumps: [], fade: true, got: target, cost: fadePlan.cost });
  } else {
    const need = target - dur;
    for (const i of pos) for (const j of pos) {
      const add = t[i] - t[j]; if (add < 3) continue;
      const v = cost(i, j);
      for (let r = 1; r <= 6; r++) {
        const got = dur + add * r; if (got > target * 1.03) break;
        if (got < target * 0.91) continue;
        cands.push({ jumps: [[i, j]], rep: r, got, cost: v + lenCost(got) + 0.15 * (r - 1) + (add < 7 ? 0.2 : 0) });
      }
    }
    void need;
  }
  cands.sort((a, b) => a.cost - b.cost);
  const picks = [], same = (p, q) => p.jumps.length === q.jumps.length && !p.fade === !q.fade && p.jumps.every((x, k) => Math.abs(t[x[0]] - t[q.jumps[k][0]]) < 3.5 && Math.abs(t[x[1]] - t[q.jumps[k][1]]) < 3.5);
  for (const x of cands) { if (picks.length >= 8) break; if (!picks.some(p => same(p, x))) picks.push(x); }
  if (target < dur && !picks.some(p => p.fade) && !opts.noFade) picks.push({ jumps: [], fade: true, got: target, cost: 1.05 });
  return picks.map(p => {
    if (p.fade) return { ...fadePlan };
    let segs;
    if (target < dur) { segs = []; let cur = 0; for (const [i, j] of p.jumps) { segs.push([cur, t[i]]); cur = t[j]; } segs.push([cur, dur]); }
    else { const [i, j] = p.jumps[0]; segs = [[0, t[i]]]; for (let r = 1; r < p.rep; r++) segs.push([t[j], t[i]]); segs.push([t[j], dur]); }
    return { segs, fade: 0, length: p.got, method: target < dur ? 'cut' : 'repeat', cost: Math.round(p.cost * 1000) / 1000 };
  });
};

// Fine-tune a join: slide the second side a few ms so the drums line up exactly
A.alignJoins = function (buf, segs) {
  const m = D.mono(buf), R = Math.round(0.03 * SR), L = Math.round(0.09 * SR), st = 8;
  const env = p => { const o = new Float32Array(L / st | 0); for (let i = 0; i < o.length; i++) { let s = 0; for (let k = 0; k < st; k++) s += Math.abs(m[p + i * st + k] || 0); o[i] = s; } return o; };
  const out = segs.map(s => s.slice());
  for (let k = 1; k < out.length; k++) {
    const A0 = Math.round(out[k - 1][1] * SR) - (L >> 1), B0 = Math.round(out[k][0] * SR) - (L >> 1);
    if (Math.abs(A0 - B0) < SR * 0.01) continue;
    const ref = env(A0); let best = -Infinity, bd = 0;
    for (let d = -R; d <= R; d += st) {
      const e = env(B0 + d); let dot = 0, n1 = 1e-9, n2 = 1e-9;
      for (let i = 0; i < ref.length; i++) { dot += ref[i] * e[i]; n1 += ref[i] ** 2; n2 += e[i] ** 2; }
      const s = dot / Math.sqrt(n1 * n2) - Math.abs(d) / R * 0.04; if (s > best) { best = s; bd = d; }
    }
    out[k][0] = Math.max(0, out[k][0] + bd / SR);
  }
  return out;
};

// ---------- beat helpers (main thread) ----------
A.nearestBeat = function (beat, x) {
  const t = beat.t; if (!t.length) return -1;
  let lo = 0, hi = t.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (t[m] < x) lo = m + 1; else hi = m; }
  return lo > 0 && x - t[lo - 1] < t[lo] - x ? lo - 1 : lo;
};
A.beatIndex = function (beat, x) { const k = A.nearestBeat(beat, x); return k >= 0 && beat.t[k] > x + 0.02 ? k - 1 : k; };
window.Analysis = A;
})();
