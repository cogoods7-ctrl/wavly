/* Wavly — DSP library: buffers, time-stretch, pitch, filters, loudness, effects, SFX, encoders */
(function () {
'use strict';
const SR = 44100;
const D = {};
D.SR = SR;

const tick = () => new Promise(r => setTimeout(r, 0));
D.tick = tick;

// ---------- Buffer helpers ----------
D.make = function (len, ch = 2) {
  return new AudioBuffer({ length: Math.max(1, Math.round(len)), numberOfChannels: ch, sampleRate: SR });
};
D.chans = function (buf) {
  const L = buf.getChannelData(0);
  const R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
  return [L, R];
};
D.fromArrays = function (L, R) {
  const b = D.make(L.length, 2);
  b.copyToChannel(L, 0);
  b.copyToChannel(R || L, 1);
  return b;
};
D.copyArrays = function (buf) {
  const [L, R] = D.chans(buf);
  return [new Float32Array(L), new Float32Array(R)];
};
D.toStereo = function (buf) {
  if (buf.numberOfChannels === 2 && buf.sampleRate === SR) return buf;
  if (buf.sampleRate !== SR) buf = D.resampleRate(buf, buf.sampleRate);
  if (buf.numberOfChannels === 1) { const m = buf.getChannelData(0); return D.fromArrays(m, m); }
  const [L, R] = D.chans(buf);
  return D.fromArrays(L, R);
};
D.resampleRate = function (buf, from) {
  const ratio = from / SR;
  const len = Math.round(buf.length / ratio);
  const out = [];
  for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) {
    const x = buf.getChannelData(c), y = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const p = i * ratio, i0 = p | 0, f = p - i0;
      y[i] = (x[i0] || 0) * (1 - f) + (x[i0 + 1] || 0) * f;
    }
    out.push(y);
  }
  return D.fromArrays(out[0], out[1] || out[0]);
};
D.silence = function (sec) { return D.make(Math.max(1, Math.round(sec * SR))); };
D.slice = function (buf, a, b) {
  const s = Math.max(0, Math.round(a * SR)), e = Math.min(buf.length, Math.round(b * SR));
  const [L, R] = D.chans(buf);
  return D.fromArrays(L.slice(s, Math.max(s + 1, e)), R.slice(s, Math.max(s + 1, e)));
};
D.concat = function (list) {
  const total = list.reduce((s, b) => s + b.length, 0);
  const L = new Float32Array(total), R = new Float32Array(total);
  let o = 0;
  for (const b of list) { const [l, r] = D.chans(b); L.set(l, o); R.set(r, o); o += b.length; }
  return D.fromArrays(L, R);
};
// Join segments with short equal-power crossfades (seconds)
D.joinXfade = function (list, xf = 0.03) {
  if (list.length === 1) return list[0];
  const n = Math.round(xf * SR);
  let total = list[0].length;
  for (let i = 1; i < list.length; i++) total += list[i].length - Math.min(n, list[i].length, list[i - 1].length);
  const L = new Float32Array(total), R = new Float32Array(total);
  const [l0, r0] = D.chans(list[0]);
  L.set(l0, 0); R.set(r0, 0);
  let end = list[0].length;
  for (let i = 1; i < list.length; i++) {
    const [l, r] = D.chans(list[i]);
    const ov = Math.min(n, l.length, end);
    const start = end - ov;
    for (let k = 0; k < ov; k++) {
      const t = (k + 0.5) / ov, gi = Math.sin(t * Math.PI / 2), go = Math.cos(t * Math.PI / 2);
      L[start + k] = L[start + k] * go + l[k] * gi;
      R[start + k] = R[start + k] * go + r[k] * gi;
    }
    L.set(l.subarray(ov), end); R.set(r.subarray(ov), end);
    end += l.length - ov;
  }
  return D.fromArrays(L, R);
};
D.peak = function (buf) {
  let p = 0;
  for (const x of D.chans(buf)) for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; }
  return p;
};
D.rmsDb = function (buf, a = 0, b = Infinity) {
  const [L, R] = D.chans(buf);
  const s = Math.max(0, Math.round(a * SR)), e = Math.min(L.length, Math.round(b * SR));
  let sum = 0;
  for (let i = s; i < e; i++) sum += L[i] * L[i] + R[i] * R[i];
  return 10 * Math.log10(sum / Math.max(1, 2 * (e - s)) + 1e-12);
};
D.isSilent = function (buf) { return D.peak(buf) < 1e-4; };
D.mono = function (buf) {
  const [L, R] = D.chans(buf), m = new Float32Array(L.length);
  for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) * 0.5;
  return m;
};

// ---------- Gain & fades ----------
D.curve = function (x, type) {
  x = Math.min(1, Math.max(0, x));
  switch (type) {
    case 'linear': return x;
    case 'exp': return x * x * x;
    case 'log': return 1 - Math.pow(1 - x, 3);
    case 's': return (1 - Math.cos(Math.PI * x)) / 2;
    default: return Math.sin(x * Math.PI / 2); // 'smooth' equal-power
  }
};
D.gain = function (buf, g) {
  const [L, R] = D.copyArrays(buf);
  for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; }
  return D.fromArrays(L, R);
};
D.dbToGain = db => Math.pow(10, db / 20);
D.gainToDb = g => 20 * Math.log10(Math.max(1e-9, g));
// fade the first `inSec` (in) and/or last `outSec` (out)
D.fade = function (buf, inSec = 0, outSec = 0, type = 'smooth') {
  const [L, R] = D.copyArrays(buf), n = L.length;
  const ni = Math.min(n, Math.round(inSec * SR)), no = Math.min(n, Math.round(outSec * SR));
  for (let i = 0; i < ni; i++) { const g = D.curve(i / ni, type); L[i] *= g; R[i] *= g; }
  for (let i = 0; i < no; i++) { const g = D.curve(i / no, type); const k = n - 1 - i; L[k] *= g; R[k] *= g; }
  return D.fromArrays(L, R);
};
// gain ramp across the whole buffer from g0 to g1 (linear in dB)
D.ramp = function (buf, g0, g1) {
  const [L, R] = D.copyArrays(buf), n = L.length;
  const d0 = D.gainToDb(Math.max(g0, 1e-4)), d1 = D.gainToDb(Math.max(g1, 1e-4));
  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n - 1);
    let g = D.dbToGain(d0 + (d1 - d0) * t);
    if (g0 === 0 && t < 0.02) g *= t / 0.02;
    if (g1 === 0 && t > 0.98) g *= (1 - t) / 0.02;
    L[i] *= g; R[i] *= g;
  }
  return D.fromArrays(L, R);
};
D.reverse = function (buf) {
  const [L, R] = D.copyArrays(buf);
  L.reverse(); R.reverse();
  return D.fromArrays(L, R);
};
D.declick = function (buf, ms = 6) { return D.fade(buf, ms / 1000, ms / 1000, 'linear'); };

// ---------- Time-stretch (WSOLA) — tempo change without pitch change ----------
// rateFn(pos01) returns tempo factor at that point (1 = unchanged, 1.1 = 10% faster)
D.stretch = async function (buf, rateFn, onProgress) {
  if (typeof rateFn === 'number') { const r = rateFn; rateFn = () => r; }
  const N = 2048, Hs = 1024, tol = 512, DEC = 4, Lc = 1024;
  const [X0, X1] = D.chans(buf);
  const n = X0.length;
  if (n < N * 2) return buf;
  const mono = D.mono(buf);
  const dn = Math.floor(n / DEC), dm = new Float32Array(dn);
  for (let i = 0; i < dn; i++) { let s = 0; for (let k = 0; k < DEC; k++) s += mono[i * DEC + k]; dm[i] = s / DEC; }
  // nominal analysis positions
  const pos = [];
  let p = 0;
  while (p < n - N) { pos.push(p); p += Hs * Math.max(0.25, Math.min(4, rateFn(p / n))); }
  const outLen = pos.length * Hs + N;
  const Y0 = new Float32Array(outLen), Y1 = new Float32Array(outLen);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  let prev = 0;
  let lastYield = performance.now();
  for (let k = 0; k < pos.length; k++) {
    let best = Math.round(pos[k]);
    if (k > 0) {
      const nat = prev + Hs;
      const nominal = Math.round(pos[k]);
      if (nat + Lc < n) {
        // coarse search in decimated domain
        const tD = (nat / DEC) | 0, LD = Lc / DEC, tolD = tol / DEC;
        let bestScore = -Infinity, bestD = 0;
        const cD = (nominal / DEC) | 0;
        for (let d = -tolD; d <= tolD; d++) {
          const c = cD + d;
          if (c < 0 || c + LD >= dn || c * DEC + N >= n) continue;
          let dot = 0, en = 1e-9;
          for (let j = 0; j < LD; j++) { const v = dm[c + j]; dot += v * dm[tD + j]; en += v * v; }
          const sc = dot / Math.sqrt(en);
          if (sc > bestScore) { bestScore = sc; bestD = c * DEC; }
        }
        // refine at full resolution
        let bestFine = bestD, bs = -Infinity;
        for (let d = -DEC + 1; d < DEC; d++) {
          const c = bestD + d;
          if (c < 0 || c + N >= n) continue;
          let dot = 0, en = 1e-9;
          for (let j = 0; j < Lc; j += 2) { const v = mono[c + j]; dot += v * mono[nat + j]; en += v * v; }
          const sc = dot / Math.sqrt(en);
          if (sc > bs) { bs = sc; bestFine = c; }
        }
        best = bestScore === -Infinity ? Math.min(nominal, n - N - 1) : bestFine;
      } else best = Math.min(nominal, n - N - 1);
    }
    best = Math.max(0, Math.min(best, n - N - 1));
    const o = k * Hs;
    for (let i = 0; i < N; i++) {
      const w = (k === 0 && i < Hs) ? 1 : win[i];
      Y0[o + i] += X0[best + i] * w;
      Y1[o + i] += X1[best + i] * w;
    }
    prev = best;
    if (performance.now() - lastYield > 40) {
      if (onProgress) onProgress(k / pos.length);
      await tick();
      lastYield = performance.now();
    }
  }
  // tail: copy remaining (fade window tail correction)
  const finalLen = pos.length * Hs + Hs;
  const out = D.fromArrays(Y0.subarray(0, finalLen), Y1.subarray(0, finalLen));
  return D.fade(out, 0, 0.005, 'linear');
};

// Resample by playback ratio (changes speed AND pitch, like a record)
D.varispeed = function (buf, ratio, outLen) {
  const [X0, X1] = D.chans(buf);
  const n = X0.length;
  const len = outLen || Math.max(1, Math.round(n / ratio));
  const step = outLen ? n / outLen : ratio;
  const Y0 = new Float32Array(len), Y1 = new Float32Array(len);
  const h = (x, i) => x[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < len; i++) {
    const p = i * step, i0 = Math.floor(p), t = p - i0;
    for (let c = 0; c < 2; c++) {
      const x = c ? X1 : X0, y = c ? Y1 : Y0;
      const xm1 = h(x, i0 - 1), x0 = h(x, i0), x1 = h(x, i0 + 1), x2 = h(x, i0 + 2);
      const a = -0.5 * xm1 + 1.5 * x0 - 1.5 * x1 + 0.5 * x2;
      const b = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
      const cc = -0.5 * xm1 + 0.5 * x1;
      y[i] = ((a * t + b) * t + cc) * t + x0;
    }
  }
  return D.fromArrays(Y0, Y1);
};

// ---------- High-quality stretch (Signalsmith Stretch) ----------
D.wsola = D.stretch;
// the result must carry about as much sound as what went in, all the way through
function healthy(o, src) { for (let i = 0; i < 6; i++) { const a = D.rmsDb(src, src.duration * i / 6, src.duration * (i + 1) / 6), b = D.rmsDb(o, o.duration * i / 6, o.duration * (i + 1) / 6); if (!(b > a - 14) && a > -55) return false; } return true; }
async function proStretch(buf, outLen, points, semis) {
  const ctx = new OfflineAudioContext(2, outLen, SR);
  const node = await SignalsmithStretch(ctx, { numberOfInputs: 0, outputChannelCount: [2] });
  node.connect(ctx.destination);
  const [l, r] = D.chans(buf), n = buf.length + SR, L = new Float32Array(n), R = new Float32Array(n); // a second of air so the tail isn't chopped
  L.set(l); R.set(r);
  await node.addBuffers([L, R]);
  for (const p of points) await node.schedule({ output: p.out, input: p.in, rate: p.rate, semitones: semis || 0, active: true });
  return await ctx.startRendering();
}
// rate: a number, or a function of position 0..1 (for gradual speed changes)
D.stretch = async function (buf, rate, onProgress) {
  if (typeof SignalsmithStretch === 'undefined' || buf.length < 8192) return D.wsola(buf, rate, onProgress);
  const fn = typeof rate === 'number' ? () => rate : rate;
  const steps = typeof rate === 'number' ? 1 : Math.max(8, Math.min(200, Math.round(buf.duration * 4)));
  const pts = []; let out = 0;
  for (let i = 0; i < steps; i++) { const r = fn((i + 0.5) / steps); pts.push({ in: i * buf.duration / steps, out, rate: r }); out += buf.duration / steps / r; }
  try {
    const o = await proStretch(buf, Math.max(1, Math.round(out * SR)), pts, 0);
    if (!healthy(o, buf)) throw new Error('silent');
    return o;
  } catch (e) { console.warn('stretch fallback', e); return D.wsola(buf, rate, onProgress); }
};
D.pitch = async function (buf, semis) {
  if (!semis) return buf;
  try {
    if (typeof SignalsmithStretch === 'undefined' || buf.length < 8192) throw new Error('short');
    const o = await proStretch(buf, buf.length, [{ in: 0, out: 0, rate: 1 }], semis);
    if (!healthy(o, buf)) throw new Error('silent');
    return o;
  } catch (e) { const r = Math.pow(2, semis / 12); return D.varispeed(await D.wsola(buf, 1 / r), 0, buf.length); }
};

// ---------- Biquad filters (RBJ cookbook) ----------
D.biquadCoefs = function (type, f0, Q = 0.707, gainDb = 0) {
  const A = Math.pow(10, gainDb / 40), w = 2 * Math.PI * Math.min(f0, SR * 0.49) / SR;
  const cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lowpass': b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'highpass': b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'bandpass': b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'peaking': b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; break;
    case 'lowshelf': {
      const s2 = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) - (A - 1) * cs + s2); b1 = 2 * A * ((A - 1) - (A + 1) * cs); b2 = A * ((A + 1) - (A - 1) * cs - s2);
      a0 = (A + 1) + (A - 1) * cs + s2; a1 = -2 * ((A - 1) + (A + 1) * cs); a2 = (A + 1) + (A - 1) * cs - s2; break;
    }
    case 'highshelf': {
      const s2 = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) + (A - 1) * cs + s2); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - s2);
      a0 = (A + 1) - (A - 1) * cs + s2; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - s2; break;
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
};
D.biquadArr = function (x, c, out) {
  const y = out || new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const [b0, b1, b2, a1, a2] = c;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = o;
    y[i] = o;
  }
  return y;
};
// filters: [{type,f,q,g}]
D.filter = function (buf, filters) {
  let [L, R] = D.copyArrays(buf);
  for (const f of filters) {
    const c = D.biquadCoefs(f.type, f.f, f.q || 0.707, f.g || 0);
    D.biquadArr(L, c, L); D.biquadArr(R, c, R);
  }
  return D.fromArrays(L, R);
};
D.EQ_PRESETS = {
  'bass boost': [{ type: 'lowshelf', f: 110, g: 6 }],
  'more bass': [{ type: 'lowshelf', f: 110, g: 4 }],
  'less bass': [{ type: 'lowshelf', f: 140, g: -6 }],
  'treble boost': [{ type: 'highshelf', f: 5000, g: 5 }],
  'brighter': [{ type: 'highshelf', f: 6000, g: 4 }, { type: 'peaking', f: 3000, q: 1, g: 2 }],
  'warmer': [{ type: 'lowshelf', f: 220, g: 3 }, { type: 'highshelf', f: 7000, g: -3 }],
  'vocal clarity': [{ type: 'peaking', f: 300, q: 1, g: -2.5 }, { type: 'peaking', f: 3000, q: 0.9, g: 4 }],
  'small speakers': [{ type: 'highpass', f: 70 }, { type: 'peaking', f: 180, q: 0.8, g: 3 }, { type: 'peaking', f: 2500, q: 0.8, g: 3 }],
  'big room': [{ type: 'lowshelf', f: 90, g: 3 }, { type: 'peaking', f: 400, q: 1, g: -2 }, { type: 'highshelf', f: 9000, g: 2 }],
  'remove rumble': [{ type: 'highpass', f: 45, q: 0.7 }],
  'muffled': [{ type: 'lowpass', f: 700, q: 0.8 }, { type: 'lowpass', f: 900, q: 0.6 }],
  'underwater': [{ type: 'lowpass', f: 450, q: 1.2 }, { type: 'lowpass', f: 600, q: 0.7 }],
  'clear the mud': [{ type: 'peaking', f: 280, q: 0.8, g: -4.5 }, { type: 'highshelf', f: 5000, g: 3 }],
  'softer highs': [{ type: 'highshelf', f: 5000, g: -4 }],
  'harder beat': [{ type: 'peaking', f: 65, q: 0.9, g: 5 }, { type: 'peaking', f: 3800, q: 1.1, g: 2.5 }],
  'radio': [{ type: 'highpass', f: 400, q: 0.8 }, { type: 'lowpass', f: 3200, q: 0.8 }, { type: 'peaking', f: 1500, q: 1, g: 4 }],
  'telephone': [{ type: 'highpass', f: 500, q: 1 }, { type: 'lowpass', f: 2800, q: 1 }, { type: 'highpass', f: 500, q: 1 }]
};
D.eq5 = function (buf, gains) { // [60,250,1k,4k,12k]
  const f = [
    { type: 'lowshelf', f: 60, g: gains[0] }, { type: 'peaking', f: 250, q: 1, g: gains[1] },
    { type: 'peaking', f: 1000, q: 1, g: gains[2] }, { type: 'peaking', f: 4000, q: 1, g: gains[3] },
    { type: 'highshelf', f: 12000, g: gains[4] }
  ].filter(x => Math.abs(x.g) > 0.01);
  return f.length ? D.filter(buf, f) : buf;
};

// ---------- Loudness (ITU BS.1770 approximation) ----------
D.lufs = function (buf) {
  const k1 = D.biquadCoefs('highshelf', 1681.97, 0.7072, 3.9998), k2 = D.biquadCoefs('highpass', 38.135, 0.5003);
  const chs = D.chans(buf).map(x => D.biquadArr(D.biquadArr(x, k1), k2));
  const blk = Math.round(0.4 * SR), hop = Math.round(0.1 * SR);
  const ms = [];
  for (let s = 0; s + blk <= chs[0].length; s += hop) {
    let z = 0;
    for (const x of chs) { let a = 0; for (let i = s; i < s + blk; i++) a += x[i] * x[i]; z += a / blk; }
    ms.push(z);
  }
  if (!ms.length) return -70;
  const ld = z => -0.691 + 10 * Math.log10(z + 1e-12);
  let g = ms.filter(z => ld(z) > -70);
  if (!g.length) return -70;
  const rel = ld(g.reduce((a, b) => a + b, 0) / g.length) - 10;
  g = g.filter(z => ld(z) > rel);
  if (!g.length) return -70;
  return ld(g.reduce((a, b) => a + b, 0) / g.length);
};
// Lookahead peak limiter
D.limit = function (buf, ceilingDb = -1, releaseMs = 80) {
  const ceil = D.dbToGain(ceilingDb);
  const [L, R] = D.copyArrays(buf), n = L.length;
  const la = Math.round(0.005 * SR);
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); need[i] = a > ceil ? ceil / a : 1; }
  // sliding minimum over [i, i+2la]
  const w = 2 * la, mn = new Float32Array(n), dq = new Int32Array(n); let h = 0, t = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (t > h && need[dq[t - 1]] >= need[i]) t--;
    dq[t++] = i;
    while (dq[h] > i + w) h++;
    mn[i] = need[dq[h]];
  }
  const rel = Math.exp(-1 / (releaseMs / 1000 * SR));
  let env = 1;
  // moving average over la of mn (smooth attack)
  let acc = 0;
  const sm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    acc += mn[i]; if (i >= la) acc -= mn[i - la];
    sm[i] = Math.min(mn[i], acc / Math.min(i + 1, la));
  }
  for (let i = 0; i < n; i++) {
    const tgt = sm[i];
    env = tgt < env ? tgt : tgt + (env - tgt) * rel;
    let l = L[i] * env, r = R[i] * env;
    if (l > ceil) l = ceil; else if (l < -ceil) l = -ceil;
    if (r > ceil) r = ceil; else if (r < -ceil) r = -ceil;
    L[i] = l; R[i] = r;
  }
  return D.fromArrays(L, R);
};
D.normalizePeak = function (buf, db = -1) {
  const p = D.peak(buf);
  if (p < 1e-6) return buf;
  return D.gain(buf, D.dbToGain(db) / p);
};
D.normalizeLoudness = function (buf, target = -14) {
  const l = D.lufs(buf);
  if (l <= -69) return buf;
  return D.limit(D.gain(buf, D.dbToGain(target - l)), -1);
};

// ---------- Dynamics / space (OfflineAudioContext) ----------
async function renderOffline(buf, build, tail = 0) {
  const len = buf.length + Math.round(tail * SR);
  const ctx = new OfflineAudioContext(2, len, SR);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  build(ctx, src, ctx.destination);
  src.start(0);
  return await ctx.startRendering();
}
D.compress = async function (buf, amount = 0.6) {
  const out = await renderOffline(buf, (ctx, src, dst) => {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -12 - 22 * amount; c.ratio.value = 2 + 6 * amount;
    c.knee.value = 8; c.attack.value = 0.005; c.release.value = 0.2;
    src.connect(c); c.connect(dst);
  });
  // makeup to original loudness
  const l0 = D.lufs(buf), l1 = D.lufs(out);
  return D.limit(D.gain(out, D.dbToGain(Math.min(12, l0 - l1))), -1);
};
D.impulse = function (sec, decay = 3) {
  const n = Math.round(sec * SR), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const e = Math.pow(1 - i / n, decay);
    L[i] = (Math.random() * 2 - 1) * e; R[i] = (Math.random() * 2 - 1) * e;
  }
  // pre-delay softness
  for (let i = 0; i < Math.min(n, 300); i++) { L[i] *= i / 300; R[i] *= i / 300; }
  return D.fromArrays(L, R);
};
D.reverb = async function (buf, size = 'hall', mix = 0.3, keepLength = true) {
  const sec = { room: 0.9, hall: 2.4, cathedral: 4.5 }[size] || 2.4;
  const ir = D.impulse(sec, size === 'room' ? 4 : 3);
  const out = await renderOffline(buf, (ctx, src, dst) => {
    const conv = ctx.createConvolver(); conv.buffer = ir;
    const dry = ctx.createGain(), wet = ctx.createGain();
    dry.gain.value = 1 - mix * 0.5; wet.gain.value = mix * 0.6;
    src.connect(dry); dry.connect(dst);
    src.connect(conv); conv.connect(wet); wet.connect(dst);
  }, keepLength ? 0 : sec);
  return D.limit(out, -1);
};
D.echo = function (buf, delaySec = 0.35, feedback = 0.4, mix = 0.35) {
  const [L, R] = D.copyArrays(buf), n = L.length;
  const d = Math.max(1, Math.round(delaySec * SR));
  const eL = new Float32Array(n), eR = new Float32Array(n);
  for (let i = d; i < n; i++) {
    eL[i] = L[i - d] + eL[i - d] * feedback;
    eR[i] = R[i - d] + eR[i - d] * feedback;
  }
  for (let i = 0; i < n; i++) { L[i] += eL[i] * mix; R[i] += eR[i] * mix; }
  return D.limit(D.fromArrays(L, R), -1);
};

// Stop on a beat and let the last hit ring out, like a real ending
D.ringOut = async function (buf, tail = 2.2) {
  const send = D.slice(buf, Math.max(0, buf.duration - 0.35), buf.duration), ir = D.impulse(tail, 3.2), n = buf.length, len = n + Math.round(tail * SR);
  const ctx = new OfflineAudioContext(2, len, SR);
  const dry = ctx.createBufferSource(); dry.buffer = D.fade(buf, 0, 0.02, 'linear'); dry.connect(ctx.destination); dry.start(0);
  const s = ctx.createBufferSource(); s.buffer = D.fade(send, 0.2, 0.02, 'linear');
  const c = ctx.createConvolver(); c.buffer = ir; const g = ctx.createGain(); g.gain.value = 0.9; s.connect(c); c.connect(g); g.connect(ctx.destination); s.start(Math.max(0, buf.duration - 0.35));
  return D.fade(D.limit(await ctx.startRendering(), -1), 0, 0.4);
};

// Ride the volume like a sound engineer: lift quiet passages, ease loud ones
D.level = function (buf, amount = 0.65) {
  const m = D.mono(buf), H = Math.round(0.25 * SR), n = Math.ceil(m.length / H), db = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let k = i * H; k < Math.min(m.length, (i + 1) * H); k += 2) { s += m[k] * m[k]; c++; } db[i] = 10 * Math.log10(s / Math.max(1, c) + 1e-9); }
  const loud = Array.from(db).filter(x => x > -50).sort((a, b) => a - b), ref = loud.length ? loud[Math.floor(loud.length * 0.6)] : -20;
  const g = new Float32Array(n), W = 7;
  for (let i = 0; i < n; i++) { let s = 0, w = 0; for (let k = -W; k <= W; k++) { const j = Math.min(n - 1, Math.max(0, i + k)); if (db[j] < -50) continue; const q = 1 - Math.abs(k) / (W + 1); s += db[j] * q; w += q; } const cur = w ? s / w : ref; g[i] = w ? Math.max(-7, Math.min(8, (ref - cur) * amount)) : 0; }
  const [L, R] = D.copyArrays(buf);
  for (let i = 0; i < L.length; i++) { const p = i / H - 0.5, a = Math.max(0, Math.min(n - 1, Math.floor(p))), b = Math.min(n - 1, a + 1), f = Math.max(0, Math.min(1, p - a)), v = Math.pow(10, (g[a] * (1 - f) + g[b] * f) / 20); L[i] *= v; R[i] *= v; }
  return D.limit(D.fromArrays(L, R), -1);
};
// Listen for obvious tone problems; returns a gentle EQ and a plain-English reason
D.toneCheck = function (buf) {
  const m = D.mono(buf), e = (lo, hi) => { let x = D.biquadArr(m, D.biquadCoefs('highpass', lo)); x = D.biquadArr(x, D.biquadCoefs('lowpass', hi)); let s = 0; for (let i = 0; i < x.length; i += 2) s += x[i] * x[i]; return 10 * Math.log10(s / (x.length / 2) + 1e-12); };
  const mid = e(500, 2000), low = e(40, 130) - mid, mud = e(200, 450) - mid, hi = e(5000, 14000) - mid, eq = [], why = [];
  if (hi < -24) { eq.push({ type: 'highshelf', f: 4500, g: Math.min(5, (-24 - hi) * 0.5 + 1.5) }); why.push('brightened a dull recording'); }
  if (hi > -3) { eq.push({ type: 'highshelf', f: 6000, g: -2.5 }); why.push('softened harsh highs'); }
  if (low > 14) { eq.push({ type: 'lowshelf', f: 110, g: -3 }); why.push('tamed boomy bass'); }
  if (low < -9) { eq.push({ type: 'lowshelf', f: 110, g: 3.5 }); why.push('filled out thin bass'); }
  if (mud > 9) { eq.push({ type: 'peaking', f: 300, q: 0.9, g: -2.5 }); why.push('cleared up muddiness'); }
  return { eq, why, low, mud, hi };
};
D.finish = function (buf, eq, gainDb) { let o = eq && eq.length ? D.filter(buf, eq) : buf; return D.limit(D.gain(o, D.dbToGain(gainDb)), -1); };
D.gainLimit = function (buf, g) { const o = D.gain(buf, g); return g > 1 && D.peak(o) > 0.97 ? D.limit(o, -0.5) : o; };
D.eqLimit = function (buf, f) { const o = D.filter(buf, f); return D.peak(o) > 0.97 ? D.limit(o, -1) : o; };

// ---------- Vocal reduction ----------
/* Works on each pitch separately: sound that sits dead-centre in the stereo picture is treated as voice and
   turned down, while bass, drum hits and anything panned to the sides is left alone. */
D.vocalReduce = function (buf, strength = 1) {
  const [L, R] = D.chans(buf), n = L.length, N = 4096, H = 1024, K = N / 2;
  const fft = window.Analysis.makeFFT(N), win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  const oL = new Float32Array(n), oR = new Float32Array(n);
  const re = new Float32Array(N), im = new Float32Array(N);
  const slow = new Float32Array(K + 1), band = new Float32Array(K + 1), cs = new Float64Array(K + 2), ss = new Float64Array(K + 2), mag = new Float32Array(K + 1), g = new Float32Array(K + 1), prev = new Float32Array(K + 1);
  for (let k = 0; k <= K; k++) { const f = k * SR / N; band[k] = f < 110 ? 0 : f < 180 ? (f - 110) / 70 : f < 9000 ? 1 : f < 13000 ? (13000 - f) / 4000 : 0; }
  for (let p = -N + H; p < n; p += H) {
    for (let i = 0; i < N; i++) { const q = p + i, w = win[i]; re[i] = q >= 0 && q < n ? L[q] * w : 0; im[i] = q >= 0 && q < n ? R[q] * w : 0; }
    fft(re, im);
    for (let k = 0; k <= K; k++) {
      const j = (N - k) % N;
      const lr = (re[k] + re[j]) / 2, li = (im[k] - im[j]) / 2, rr = (im[k] + im[j]) / 2, ri = (re[j] - re[k]) / 2;
      const pl = lr * lr + li * li, pr = rr * rr + ri * ri, cr = lr * rr + li * ri;
      const sim = Math.max(0, 2 * cr / (pl + pr + 1e-12));     // 1 = dead centre
      mag[k] = Math.sqrt(pl + pr);
      g[k] = Math.min(1, Math.max(0, (sim - 0.35) / 0.5));
    }
    for (let k = 0; k <= K; k++) { cs[k + 1] = cs[k] + mag[k]; ss[k + 1] = ss[k] + slow[k]; }
    for (let k = 0; k <= K; k++) {
      // drum hits are wide in pitch and sudden in time — protect them
      const a = Math.max(0, k - 60), b = Math.min(K, k + 60), now = cs[b + 1] - cs[a], was = ss[b + 1] - ss[a];
      const drum = Math.min(1, Math.max(0, (now / (was + 1e-9) - 1.7) / 1.6));
      slow[k] = 0.72 * slow[k] + 0.28 * mag[k];
      const cut = band[k] * strength * g[k] * (1 - 0.75 * drum);
      const gain = Math.max(0.03, 1 - cut);
      prev[k] = gain < prev[k] ? 0.4 * prev[k] + 0.6 * gain : 0.65 * prev[k] + 0.35 * gain;
    }
    for (let k = 0; k <= K; k++) { const v = prev[k]; re[k] *= v; im[k] *= v; if (k && k < K) { re[N - k] *= v; im[N - k] *= v; } }
    // inverse FFT by swapping parts
    fft(im, re);
    for (let i = 0; i < N; i++) { const q = p + i; if (q >= 0 && q < n) { const w = win[i] / N / 2; oL[q] += re[i] * w; oR[q] += im[i] * w; } }
  }
  return D.fromArrays(oL, oR);
};
D.isMonoish = function (buf) {
  const [L, R] = D.chans(buf);
  let s = 0, d = 0;
  for (let i = 0; i < L.length; i += 7) { s += Math.abs(L[i] + R[i]); d += Math.abs(L[i] - R[i]); }
  return d / (s + 1e-9) < 0.02;
};

// ---------- Censor ----------
D.bleep = function (buf, freq = 1000) {
  const n = buf.length, L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = Math.sin(2 * Math.PI * freq * i / SR) * 0.25;
  return D.fade(D.fromArrays(L, new Float32Array(L)), 0.005, 0.005, 'linear');
};

// ---------- Silence detection ----------
D.findAudible = function (buf, thresholdDb = -48) {
  const th = D.dbToGain(thresholdDb);
  const [L, R] = D.chans(buf), n = L.length, w = Math.round(0.01 * SR);
  let first = -1, last = -1;
  for (let s = 0; s < n; s += w) {
    let p = 0; for (let i = s; i < Math.min(n, s + w); i++) p = Math.max(p, Math.abs(L[i]), Math.abs(R[i]));
    if (p > th) { if (first < 0) first = s; last = Math.min(n, s + w); }
  }
  if (first < 0) return null;
  return { start: first / SR, end: last / SR };
};

// ---------- Sound effects (synthesized, royalty-free) ----------
function noiseBuf(ctx, sec) {
  const b = ctx.createBuffer(2, Math.round(sec * SR), SR);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  return b;
}
async function synth(sec, fn) {
  const ctx = new OfflineAudioContext(2, Math.round(sec * SR), SR);
  const out = ctx.createGain(); out.connect(ctx.destination);
  fn(ctx, out, sec);
  const b = await ctx.startRendering();
  return D.normalizePeak(b, -3);
}
D.SFX = {
  whoosh: { label: 'Whoosh', sec: 1.3, make: () => synth(1.3, (ctx, out, s) => {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, s);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.4;
    f.frequency.setValueAtTime(250, 0); f.frequency.exponentialRampToValueAtTime(3800, s * 0.55); f.frequency.exponentialRampToValueAtTime(500, s);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, 0); g.gain.exponentialRampToValueAtTime(1, s * 0.55); g.gain.exponentialRampToValueAtTime(0.0001, s);
    const p = ctx.createStereoPanner(); p.pan.setValueAtTime(-0.8, 0); p.pan.linearRampToValueAtTime(0.8, s);
    n.connect(f); f.connect(g); g.connect(p); p.connect(out); n.start();
  }) },
  riser: { label: 'Riser', sec: 4, make: () => synth(4, (ctx, out, s) => {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, s);
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.setValueAtTime(150, 0); f.frequency.exponentialRampToValueAtTime(7000, s);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.001, 0); g.gain.exponentialRampToValueAtTime(0.7, s * 0.97); g.gain.linearRampToValueAtTime(0, s);
    n.connect(f); f.connect(g); g.connect(out); n.start();
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(110, 0); o.frequency.exponentialRampToValueAtTime(880, s);
    const og = ctx.createGain(); og.gain.setValueAtTime(0.001, 0); og.gain.exponentialRampToValueAtTime(0.25, s * 0.97); og.gain.linearRampToValueAtTime(0, s);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3000;
    o.connect(lp); lp.connect(og); og.connect(out); o.start();
  }) },
  downlifter: { label: 'Downlifter', sec: 2.5, make: () => synth(2.5, (ctx, out, s) => {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, s);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(9000, 0); f.frequency.exponentialRampToValueAtTime(120, s);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.8, 0); g.gain.exponentialRampToValueAtTime(0.001, s);
    n.connect(f); f.connect(g); g.connect(out); n.start();
  }) },
  boom: { label: 'Boom', sec: 2, make: () => synth(2, (ctx, out, s) => {
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(130, 0); o.frequency.exponentialRampToValueAtTime(32, 1.2);
    const g = ctx.createGain(); g.gain.setValueAtTime(1, 0); g.gain.exponentialRampToValueAtTime(0.001, s);
    o.connect(g); g.connect(out); o.start();
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 0.4);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(0.7, 0); ng.gain.exponentialRampToValueAtTime(0.001, 0.35);
    n.connect(f); f.connect(ng); ng.connect(out); n.start();
  }) },
  impact: { label: 'Impact', sec: 2.5, make: () => synth(2.5, (ctx, out, s) => {
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(90, 0); o.frequency.exponentialRampToValueAtTime(40, 0.8);
    const g = ctx.createGain(); g.gain.setValueAtTime(1, 0); g.gain.exponentialRampToValueAtTime(0.001, 1.6);
    o.connect(g); g.connect(out); o.start();
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, s);
    const conv = ctx.createConvolver(); conv.buffer = D.impulse(2.2, 3);
    const ng = ctx.createGain(); ng.gain.setValueAtTime(1, 0); ng.gain.exponentialRampToValueAtTime(0.001, 0.12);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 600;
    n.connect(hp); hp.connect(ng); ng.connect(out); ng.connect(conv);
    const cg = ctx.createGain(); cg.gain.value = 0.25; conv.connect(cg); cg.connect(out); n.start();
  }) },
  scratch: { label: 'Record scratch', sec: 0.7, make: () => synth(0.7, (ctx, out, s) => {
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const pts = [[0, 300], [0.12, 900], [0.2, 180], [0.34, 1100], [0.45, 250], [0.6, 600], [0.7, 120]];
    o.frequency.setValueAtTime(pts[0][1], 0); pts.slice(1).forEach(([t, f]) => o.frequency.linearRampToValueAtTime(f, t));
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, s);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2.5;
    bp.frequency.setValueAtTime(800, 0); pts.slice(1).forEach(([t, f]) => bp.frequency.linearRampToValueAtTime(f * 2.2, t));
    const g = ctx.createGain(); g.gain.setValueAtTime(0.9, 0); g.gain.setValueAtTime(0.9, s - 0.05); g.gain.linearRampToValueAtTime(0, s);
    const og = ctx.createGain(); og.gain.value = 0.35;
    o.connect(og); og.connect(bp); n.connect(bp); bp.connect(g); g.connect(out); o.start(); n.start();
  }) },
  rewind: { label: 'Rewind', sec: 1.6, make: () => synth(1.6, (ctx, out, s) => {
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(140, 0); o.frequency.exponentialRampToValueAtTime(1400, s);
    const lfo = ctx.createOscillator(); lfo.frequency.setValueAtTime(6, 0); lfo.frequency.linearRampToValueAtTime(28, s);
    const lg = ctx.createGain(); lg.gain.value = 0.5;
    const g = ctx.createGain(); g.gain.value = 0.5;
    lfo.connect(lg); lg.connect(g.gain);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2; bp.frequency.setValueAtTime(500, 0); bp.frequency.exponentialRampToValueAtTime(4000, s);
    const env = ctx.createGain(); env.gain.setValueAtTime(0.2, 0); env.gain.linearRampToValueAtTime(1, s * 0.8); env.gain.linearRampToValueAtTime(0, s);
    o.connect(bp); bp.connect(g); g.connect(env); env.connect(out); o.start(); lfo.start();
  }) },
  clap: { label: 'Clap', sec: 0.5, make: () => synth(0.5, (ctx, out) => {
    [0, 0.012, 0.024].forEach((t, i) => {
      const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 0.4);
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1200; bp.Q.value = 1;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, 0); g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + (i === 2 ? 0.3 : 0.03));
      n.connect(bp); bp.connect(g); g.connect(out); n.start();
    });
  }) },
  snap: { label: 'Finger snap', sec: 0.3, make: () => synth(0.3, (ctx, out) => {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 0.3);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2800; bp.Q.value = 3;
    const g = ctx.createGain(); g.gain.setValueAtTime(1, 0); g.gain.exponentialRampToValueAtTime(0.001, 0.12);
    n.connect(bp); bp.connect(g); g.connect(out); n.start();
  }) },
  swell: { label: 'Cymbal swell', sec: 2.5, make: () => synth(2.5, (ctx, out, s) => {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, s);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 5000;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.001, 0); g.gain.exponentialRampToValueAtTime(1, s - 0.03); g.gain.linearRampToValueAtTime(0, s);
    n.connect(hp); hp.connect(g); g.connect(out); n.start();
  }) },
  airhorn: { label: 'Air horn', sec: 1.4, make: () => synth(1.4, (ctx, out, s) => {
    [415, 420, 523, 528].forEach(f => {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(0.2, 0.03); g.gain.setValueAtTime(0.2, s - 0.15); g.gain.linearRampToValueAtTime(0, s);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3500;
      o.connect(lp); lp.connect(g); g.connect(out); o.start();
    });
  }) },
  ding: { label: 'Bell ding', sec: 2, make: () => synth(2, (ctx, out, s) => {
    [[880, 1], [2420, 0.4], [4750, 0.2]].forEach(([f, a]) => {
      const o = ctx.createOscillator(); o.frequency.value = f;
      const g = ctx.createGain(); g.gain.setValueAtTime(a, 0); g.gain.exponentialRampToValueAtTime(0.001, s * (f > 1000 ? 0.5 : 1));
      o.connect(g); g.connect(out); o.start();
    });
  }) },
  laser: { label: 'Laser zap', sec: 0.4, make: () => synth(0.4, (ctx, out, s) => {
    const o = ctx.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(2400, 0); o.frequency.exponentialRampToValueAtTime(120, s);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.5, 0); g.gain.exponentialRampToValueAtTime(0.001, s);
    o.connect(g); g.connect(out); o.start();
  }) },
  thunder: { label: 'Thunder', sec: 4.5, make: () => synth(4.5, (ctx, out, s) => {
    [0, 0.35, 0.9, 1.7].forEach((t, i) => {
      const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, s);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(i ? 420 : 3500, t); lp.frequency.exponentialRampToValueAtTime(90, t + (i ? 1.6 : 0.7));
      const g = ctx.createGain(); g.gain.setValueAtTime(0, 0); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime([1, 0.8, 0.9, 0.6][i], t + 0.04 + i * 0.08); g.gain.exponentialRampToValueAtTime(0.001, Math.min(s, t + 2.6));
      n.connect(lp); lp.connect(g); g.connect(out); n.start();
    });
  }) },
  glass: { label: 'Glass break', sec: 1.6, make: () => synth(1.6, (ctx, out, s) => {
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 0.3);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3500;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.9, 0); g.gain.exponentialRampToValueAtTime(0.001, 0.2); n.connect(hp); hp.connect(g); g.connect(out); n.start();
    for (let i = 0; i < 38; i++) {
      const t = Math.pow(Math.random(), 2) * 0.9, o = ctx.createOscillator(); o.frequency.value = 2200 + Math.random() * 7500;
      const q = ctx.createGain(); q.gain.setValueAtTime(0, 0); q.gain.setValueAtTime(0.16 * (1 - t), t); q.gain.exponentialRampToValueAtTime(0.0005, t + 0.06 + Math.random() * 0.3);
      const p = ctx.createStereoPanner(); p.pan.value = Math.random() * 1.6 - 0.8; o.connect(q); q.connect(p); p.connect(out); o.start(t); o.stop(Math.min(s, t + 0.5));
    }
  }) },
  heartbeat: { label: 'Heartbeat', sec: 3.2, make: () => synth(3.2, (ctx, out) => {
    [0, 0.28, 1.05, 1.33, 2.1, 2.38].forEach((t, i) => {
      const o = ctx.createOscillator(); o.frequency.setValueAtTime(i % 2 ? 62 : 74, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.16);
      const g = ctx.createGain(); g.gain.setValueAtTime(0, 0); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(i % 2 ? 0.7 : 1, t + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.3);
    });
  }) },
  applause: { label: 'Applause', sec: 5, make: () => synth(5, (ctx, out, s) => {
    const len = Math.round(s * SR), b = ctx.createBuffer(2, len, SR);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let k = 0; k < 1500; k++) { const p = Math.random() * len | 0, a = 0.2 + Math.random() * 0.8, dec = 180 + Math.random() * 380; for (let i = 0; i < 1800 && p + i < len; i++) d[p + i] += (Math.random() * 2 - 1) * a * Math.exp(-i / dec); } }
    const n = ctx.createBufferSource(); n.buffer = b; const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1500; bp.Q.value = 0.5;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.001, 0); g.gain.linearRampToValueAtTime(1, 0.7); g.gain.setValueAtTime(1, 3); g.gain.linearRampToValueAtTime(0, s); n.connect(bp); bp.connect(g); g.connect(out); n.start();
  }) },
  drumroll: { label: 'Drum roll', sec: 3, make: () => synth(3, (ctx, out, s) => {
    for (let t = 0; t < s - 0.35; t += 0.045) { const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 0.09); const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1900; bp.Q.value = 0.6; const g = ctx.createGain(); const v = 0.25 + 0.55 * t / s; g.gain.setValueAtTime(v * (0.85 + Math.random() * 0.3), t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.085); n.connect(bp); bp.connect(g); g.connect(out); n.start(t); }
    const n = ctx.createBufferSource(); n.buffer = noiseBuf(ctx, 0.5); const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500; const g = ctx.createGain(); g.gain.setValueAtTime(1, s - 0.35); g.gain.exponentialRampToValueAtTime(0.001, s); n.connect(hp); hp.connect(g); g.connect(out); n.start(s - 0.35);
  }) },
  click: { label: 'Woodblock', sec: 0.15, make: () => synth(0.15, (ctx, out) => {
    const o = ctx.createOscillator(); o.frequency.value = 1250;
    const g = ctx.createGain(); g.gain.setValueAtTime(1, 0); g.gain.exponentialRampToValueAtTime(0.001, 0.09);
    o.connect(g); g.connect(out); o.start();
  }) }
};
const sfxCache = {};
D.makeSfx = async function (key) {
  if (!sfxCache[key]) sfxCache[key] = await D.SFX[key].make();
  return sfxCache[key];
};

// ---------- FFT (radix-2, in place) ----------
D.fft = function (re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar; im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar; im[i + k] += ai;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
};

// ---------- Encoders ----------
function writeStr(v, o, s) { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }
D.encodeWav = function (buf, bits = 16, tags = {}) {
  const [L, R] = D.chans(buf), n = L.length, bps = bits / 8;
  // LIST INFO chunk
  const info = [];
  const add = (id, val) => { if (val) { const s = String(val) + '\0'; const pad = s.length % 2; info.push({ id, s: s + (pad ? '\0' : '') }); } };
  add('INAM', tags.title); add('IART', tags.artist); add('IPRD', tags.album); add('ISFT', 'Wavly');
  const infoLen = info.length ? 4 + info.reduce((a, x) => a + 8 + x.s.length, 0) : 0;
  const dataLen = n * 2 * bps;
  const total = 44 + dataLen + (infoLen ? 8 + infoLen : 0);
  const ab = new ArrayBuffer(total), v = new DataView(ab);
  writeStr(v, 0, 'RIFF'); v.setUint32(4, total - 8, true); writeStr(v, 8, 'WAVE');
  writeStr(v, 12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 2 * bps, true); v.setUint16(32, 2 * bps, true); v.setUint16(34, bits, true);
  writeStr(v, 36, 'data'); v.setUint32(40, dataLen, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (const x of [L[i], R[i]]) {
      const s = Math.max(-1, Math.min(1, x));
      if (bits === 16) { v.setInt16(o, s < 0 ? s * 32768 : s * 32767, true); o += 2; }
      else { const iv = Math.round(s < 0 ? s * 8388608 : s * 8388607); v.setUint8(o, iv & 255); v.setUint8(o + 1, (iv >> 8) & 255); v.setUint8(o + 2, (iv >> 16) & 255); o += 3; }
    }
  }
  if (infoLen) {
    writeStr(v, o, 'LIST'); v.setUint32(o + 4, infoLen, true); writeStr(v, o + 8, 'INFO'); o += 12;
    for (const x of info) { writeStr(v, o, x.id); v.setUint32(o + 4, x.s.length, true); writeStr(v, o + 8, x.s); o += 8 + x.s.length; }
  }
  return new Uint8Array(ab);
};
function id3(tags) {
  const frames = [];
  const enc = new TextEncoder();
  const frame = (id, text) => {
    if (!text) return;
    // UTF-16 with BOM for full character support
    const s = String(text);
    const body = new Uint8Array(1 + 2 + s.length * 2);
    body[0] = 1; body[1] = 0xff; body[2] = 0xfe;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); body[3 + i * 2] = c & 255; body[4 + i * 2] = c >> 8; }
    const f = new Uint8Array(10 + body.length);
    for (let i = 0; i < 4; i++) f[i] = id.charCodeAt(i);
    const sz = body.length; f[4] = (sz >>> 24) & 255; f[5] = (sz >>> 16) & 255; f[6] = (sz >>> 8) & 255; f[7] = sz & 255;
    f.set(body, 10);
    frames.push(f);
  };
  frame('TIT2', tags.title); frame('TPE1', tags.artist); frame('TALB', tags.album); frame('TSSE', 'Wavly');
  void enc;
  const size = frames.reduce((a, f) => a + f.length, 0);
  const h = new Uint8Array(10 + size);
  h.set([0x49, 0x44, 0x33, 3, 0, 0], 0);
  h[6] = (size >> 21) & 127; h[7] = (size >> 14) & 127; h[8] = (size >> 7) & 127; h[9] = size & 127;
  let o = 10; for (const f of frames) { h.set(f, o); o += f.length; }
  return h;
}
D.encodeMp3 = async function (buf, kbps = 192, tags = {}, onProgress) {
  if (typeof lamejs === 'undefined') throw new Error('MP3 encoder not available');
  const [L, R] = D.chans(buf), n = L.length;
  const enc = new lamejs.Mp3Encoder(2, SR, kbps);
  const chunks = [id3(tags)];
  const block = 1152 * 20;
  const l16 = new Int16Array(block), r16 = new Int16Array(block);
  let last = performance.now();
  for (let s = 0; s < n; s += block) {
    const m = Math.min(block, n - s);
    for (let i = 0; i < m; i++) {
      const a = Math.max(-1, Math.min(1, L[s + i])), b = Math.max(-1, Math.min(1, R[s + i]));
      l16[i] = a < 0 ? a * 32768 : a * 32767; r16[i] = b < 0 ? b * 32768 : b * 32767;
    }
    const out = enc.encodeBuffer(l16.subarray(0, m), r16.subarray(0, m));
    if (out.length) chunks.push(new Uint8Array(out));
    if (performance.now() - last > 50) { if (onProgress) onProgress(s / n); await tick(); last = performance.now(); }
  }
  const end = enc.flush();
  if (end.length) chunks.push(new Uint8Array(end));
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const res = new Uint8Array(total);
  let o = 0; for (const c of chunks) { res.set(c, o); o += c.length; }
  return res;
};

window.DSP = D;
})();
