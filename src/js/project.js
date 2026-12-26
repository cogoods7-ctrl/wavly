/* Wavly — project model: tracks, clips, history, playback, rendering, file I/O */
(function () {
'use strict';
const D = window.DSP, SR = D.SR;
const P = {};
let uid = 1;
const nid = (p) => p + (uid++).toString(36) + Math.random().toString(36).slice(2, 6);

// Audio buffer store (immutable buffers referenced by clips)
P.buffers = new Map();
P.addBuffer = function (buf) { const id = nid('b'); P.buffers.set(id, buf); return id; };
P.buf = id => P.buffers.get(id);

const TRACK_COLORS = ['#2ee6c9', '#5aa9ff', '#ffb547', '#ff6b9a', '#a58bff', '#7ddf64', '#ff8a5c', '#4fd1e8'];

P.blank = function () {
  return { name: 'Untitled', tracks: [], markers: [], sections: [], beat: null, loop: { on: false, a: 0, b: 0 }, version: 1 };
};
P.S = P.blank();
P.sel = { a: 0, b: 0 };        // time selection (seconds)
P.targets = [];               // selected track ids (empty = all)
P.playhead = 0;
P.dirty = false;
P.listeners = [];
P.on = fn => P.listeners.push(fn);
P.emit = (what) => P.listeners.forEach(fn => { try { fn(what); } catch (e) { console.error(e); } });

// ---------- History ----------
const hist = { stack: [], idx: -1, max: 60 };
P.history = hist;
function snapshot() { return JSON.stringify(P.S); }
P.resetHistory = function (label = 'Opened') {
  hist.stack = [{ label, state: snapshot(), time: Date.now() }]; hist.idx = 0;
  P.gc();
};
P.commit = function (label, opts = {}) {
  hist.stack = hist.stack.slice(0, hist.idx + 1);
  hist.stack.push({ label, state: snapshot(), time: Date.now(), imp: !!opts.imp });
  hist.idx = hist.stack.length - 1;
  P.setDirty(true);
  P.gc();
  // keep memory in check on small computers: forget the oldest in-between steps, never the original song
  const first = P.originalIndex() + 1;
  while (hist.stack.length > first + 3 && (hist.stack.length > hist.max || P.memory() > 1.1e9)) { hist.stack.splice(first, 1); hist.idx--; P.gc(); }
  P.emit('change');
};
// the step where the songs had just been added and nothing was edited yet
P.originalIndex = function () { let i = 0; while (hist.stack[i + 1] && hist.stack[i + 1].imp) i++; return i; };
P.memory = function () { let b = 0; for (const x of P.buffers.values()) b += x.length * 8; return b; };
P.jump = function (i) {
  if (i < 0 || i >= hist.stack.length) return false;
  hist.idx = i;
  P.S = JSON.parse(hist.stack[i].state);
  P.targets = P.targets.filter(id => P.S.tracks.some(t => t.id === id));
  P.clampSel();
  P.setDirty(true);
  P.emit('change');
  return true;
};
// put an earlier version back as the working copy, without losing the steps in between
P.restore = function (entry) { P.S = JSON.parse(entry.state); P.targets = P.targets.filter(id => P.S.tracks.some(t => t.id === id)); P.clampSel(); };
P.clampSel = function () { const e = P.end(); if (P.sel.b > e) P.sel.b = e; if (P.sel.a >= P.sel.b - 0.01) P.sel = { a: 0, b: 0 }; P.playhead = Math.min(P.playhead, e); };
P.undo = () => P.jump(hist.idx - 1);
P.redo = () => P.jump(hist.idx + 1);
P.canUndo = () => hist.idx > 0;
P.canRedo = () => hist.idx < hist.stack.length - 1;
P.clipboard = null;
P.gc = function () {
  const used = new Set();
  const scan = s => { const st = typeof s === 'string' ? JSON.parse(s) : s; st.tracks.forEach(t => t.clips.forEach(c => used.add(c.buf))); };
  hist.stack.forEach(h => scan(h.state));
  scan(P.S);
  if (P.clipboard) P.clipboard.tracks.forEach(t => t.clips.forEach(c => used.add(c.buf)));
  for (const id of P.buffers.keys()) if (!used.has(id)) P.buffers.delete(id);
};
P.setDirty = function (d) { P.dirty = d; if (window.native) window.native.setDirty(d); };

// ---------- Track & clip helpers ----------
P.addTrack = function (name, opts = {}) {
  const t = { id: nid('t'), name: name || `Track ${P.S.tracks.length + 1}`, vol: 1, pan: 0, mute: false, solo: false,
    color: TRACK_COLORS[P.S.tracks.length % TRACK_COLORS.length], env: [], clips: [], kind: opts.kind || 'audio' };
  P.S.tracks.push(t);
  return t;
};
P.track = id => P.S.tracks.find(t => t.id === id);
P.clipEnd = c => c.start + c.dur;
P.trackEnd = t => t.clips.reduce((m, c) => Math.max(m, P.clipEnd(c)), 0);
P.end = () => P.S.tracks.reduce((m, t) => Math.max(m, P.trackEnd(t)), 0);
P.hasAudio = () => P.S.tracks.some(t => t.clips.length);
P.addClip = function (track, bufId, start, name) {
  const b = P.buf(bufId);
  const c = { id: nid('c'), buf: bufId, off: 0, dur: b.duration, start: q(Math.max(0, start)), name: name || track.name };
  track.clips.push(c);
  track.clips.sort((x, y) => x.start - y.start);
  return c;
};
// tracks an operation applies to
P.targetTracks = function () {
  const t = P.S.tracks.filter(t => P.targets.includes(t.id));
  return t.length ? t : P.S.tracks.filter(t => t.clips.length || t.kind === 'audio');
};
// the songs themselves (not count-ins, sound effects or voice-overs), unless tracks are picked by hand
P.songTracks = function () {
  const t = P.S.tracks.filter(t => P.targets.includes(t.id) && t.clips.length); if (t.length) return t;
  const a = P.S.tracks.filter(t => t.kind === 'audio' && t.clips.length && !t.mute); if (a.length) return a;
  return P.S.tracks.filter(t => t.clips.length);
};
const q = t => Math.round(t * SR) / SR; // everything lands on a whole sample so joins are seamless
P.q = q;
P.splitAt = function (track, t) {
  const out = [];
  for (const c of track.clips) {
    if (t > c.start + 0.0005 && t < P.clipEnd(c) - 0.0005) {
      const left = { ...c, dur: t - c.start };
      const right = { ...c, id: nid('c'), start: t, off: c.off + (t - c.start), dur: P.clipEnd(c) - t };
      out.push(left, right);
    } else out.push(c);
  }
  track.clips = out.sort((a, b) => a.start - b.start);
};
// shift everything at/after t by delta (clips, envelope, and optionally markers)
P.shiftAfter = function (track, t, delta) {
  for (const c of track.clips) if (c.start >= t - 0.0005) c.start = Math.max(0, c.start + delta);
  for (const p of track.env) if (p.t >= t) p.t = Math.max(0, p.t + delta);
};
/* Move everything that is attached to the music (counts, sections, markers) when the music is rearranged.
   segs: [{a, b, to, k}] = old time a..b now starts at `to`, stretched by k */
P.mapSegs = (list) => { let pos = 0; return list.map(([a, b]) => { const s = { a, b, to: pos, k: 1 }; pos += b - a; return s; }); };
P.mapTime = (segs, t) => { for (const s of segs) if (t >= s.a - 1e-6 && t < s.b - 1e-6) return s.to + (t - s.a) * s.k; const l = segs[segs.length - 1]; return l && Math.abs(t - l.b) < 1e-3 ? l.to + (l.b - l.a) * l.k : null; };
P.remap = function (segs) {
  const S = P.S;
  if (S.beat) {
    const t = [], c = [];
    for (const s of segs) for (let i = 0; i < S.beat.t.length; i++) { const x = S.beat.t[i]; if (x >= s.a - 0.04 && x < s.b - 0.04) { t.push(+Math.max(0, s.to + (x - s.a) * s.k).toFixed(4)); c.push(S.beat.c[i]); } }
    if (t.length > 3) {
      const d = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b), per = d[d.length >> 1];
      S.beat = { ...S.beat, t, c, period: per, bpm: Math.round(6000 / per) / 100 };
    } else S.beat = null;
  }
  const out = [];
  for (const s of segs) for (const x of S.sections || []) {
    const a = Math.max(s.a, x.a), b = Math.min(s.b, x.b); if (b - a < 0.05) continue;
    const n = { ...x, a: s.to + (a - s.a) * s.k, b: s.to + (b - s.a) * s.k }, l = out[out.length - 1];
    if (l && l.src === x && n.a > l.a) l.b = n.b; else { n.src = x; out.push(n); }
  }
  S.sections = out.filter(x => x.b - x.a > 0.8).map(({ src, ...x }) => x);
  const mk = []; for (const s of segs) for (const m of S.markers) if (m.t >= s.a - 1e-3 && m.t < s.b - 1e-3) mk.push({ ...m, id: mk.some(z => z.id === m.id) ? nid('m') : m.id, t: s.to + (m.t - s.a) * s.k });
  S.markers = mk;
  if (S.loop.on || S.loop.b) S.loop = { on: false, a: 0, b: 0 };
};
/* Rebuild tracks from a list of [from, to] pieces of the current timeline. Used for cutting, repeating and keeping.
   Song tracks get a short crossfade at every join, so there is no click or bump. */
P.arrange = function (list, opts = {}) {
  list = list.map(([a, b]) => [q(a), q(b)]).filter(([a, b]) => b - a > 0.001);
  const tracks = opts.tracks || (P.targets.length ? P.S.tracks.filter(t => P.targets.includes(t.id)) : P.S.tracks);
  const segs = P.mapSegs(list), xf = opts.xf || 0.03;
  for (const t of tracks) {
    const old = { ...t, clips: t.clips }, clips = [];
    for (const s of segs) for (const c of old.clips) {
      const a = Math.max(s.a, c.start), b = Math.min(s.b, P.clipEnd(c)); if (b - a < 0.0005) continue;
      if (t.kind !== 'audio' && a > c.start + 0.05 && a === s.a) continue; // don't leave half a sound effect behind
      clips.push({ ...c, id: nid('c'), start: q(s.to + (a - s.a)), off: q(c.off + (a - c.start)), dur: q(b - a) });
    }
    t.clips = clips.sort((x, y) => x.start - y.start);
    if (t.env.length) {
      const env = []; for (const s of segs) { env.push({ t: s.to, g: envAt(t.env, s.a) }); for (const p of t.env) if (p.t > s.a && p.t < s.b) env.push({ t: s.to + p.t - s.a, g: p.g }); env.push({ t: s.to + (s.b - s.a) - 0.001, g: envAt(t.env, s.b) }); }
      t.env = env;
    }
    if (t.kind === 'audio') for (let k = 1; k < segs.length; k++) {
      const A = segs[k - 1].b, B = segs[k].a, J = segs[k].to; if (Math.abs(A - B) < 0.0005) continue;
      const h = q(Math.min(xf / 2, (segs[k].b - B) / 3, (segs[k - 1].b - segs[k - 1].a) / 3)); if (h < 0.001 || B - h < 0) continue;
      if (!P.trackHasAudioIn(old, A - 0.01, A) || !P.trackHasAudioIn(old, B, B + 0.01)) continue;
      const x = P.renderTrackRange(old, A - h, A + h), y = P.renderTrackRange(old, B - h, B + h);
      const [xl, xr] = D.chans(x), [yl, yr] = D.chans(y), n = Math.min(xl.length, yl.length), l = new Float32Array(n), r = new Float32Array(n);
      for (let i = 0; i < n; i++) { const u = (i + 0.5) / n * Math.PI / 2, go = Math.cos(u), gi = Math.sin(u); l[i] = xl[i] * go + yl[i] * gi; r[i] = xr[i] * go + yr[i] * gi; }
      P.removeRange(t, q(J - h), q(J + h), false);
      const c = P.addClip(t, P.addBuffer(D.fromArrays(l, r)), q(J - h), t.name); c.j = 1;
    }
  }
  if (!P.targets.length || tracks.some(t => t.kind === 'audio')) P.remap(segs);
  return segs;
};
// remove range on a track; ripple closes the gap
P.removeRange = function (track, a, b, ripple = true) {
  P.splitAt(track, a); P.splitAt(track, b);
  track.clips = track.clips.filter(c => !(c.start >= a - 0.0005 && P.clipEnd(c) <= b + 0.0005));
  track.env = track.env.filter(p => !(p.t > a && p.t < b));
  if (ripple) P.shiftAfter(track, b, -(b - a));
};
P.insertGap = function (track, t, dur) {
  P.splitAt(track, t);
  P.shiftAfter(track, t, dur);
};
// mix a track's clips in [a,b) into one buffer (no volume/env)
P.renderTrackRange = function (track, a, b) {
  const len = Math.max(1, Math.round((b - a) * SR));
  const L = new Float32Array(len), R = new Float32Array(len);
  for (const c of track.clips) {
    const cs = Math.max(a, c.start), ce = Math.min(b, P.clipEnd(c));
    if (ce <= cs) continue;
    const [bl, br] = D.chans(P.buf(c.buf));
    const srcStart = Math.round((c.off + (cs - c.start)) * SR);
    const dst = Math.round((cs - a) * SR);
    const n = Math.min(Math.round((ce - cs) * SR), len - dst, bl.length - srcStart);
    for (let i = 0; i < n; i++) { L[dst + i] += bl[srcStart + i]; R[dst + i] += br[srcStart + i]; }
  }
  return D.fromArrays(L, R);
};
P.trackHasAudioIn = (track, a, b) => track.clips.some(c => c.start < b && P.clipEnd(c) > a);

// Replace [a,b) on a track with processed audio. fn(buffer) -> buffer (may change length). Ripple on length change.
P.applyToRange = async function (track, a, b, fn, opts = {}) {
  if (!P.trackHasAudioIn(track, a, b)) return null;
  a = q(a); b = q(b);
  if (opts.trim) { // only touch the stretch where this track actually has sound
    const ts = Math.min(...track.clips.map(c => c.start)), te = P.trackEnd(track);
    if (a < ts - 0.01 || b > te + 0.01) {
      const a2 = Math.max(a, ts), b2 = Math.min(b, te), k = opts.newDur != null ? opts.newDur / (b - a) : 1;
      const d = await P.applyToRange(track, a2, b2, fn, { ...opts, trim: false, newDur: opts.newDur != null ? (b2 - a2) * k : undefined }); if (d === null) return null;
      const sh = (a2 - a) * (k - 1); if (Math.abs(sh) > 1e-6) for (const c of track.clips) if (c.start >= a2 - 0.03) c.start = q(Math.max(0, c.start + sh));
      return opts.newDur != null ? opts.newDur - (b - a) : d;
    }
  }
  // work slightly past both edges, then crossfade back into the untouched music
  const end = P.trackEnd(track), h = opts.xf == null ? 0.02 : opts.xf;
  const ha = q(Math.min(h, a)), hb = q(Math.max(0, Math.min(h, end - b)));
  const src = P.renderTrackRange(track, a - ha, b + hb);
  let out = await fn(src); if (!out) return null;
  const core = opts.newDur != null ? q(opts.newDur) : out.length === src.length ? q(b - a) : q(out.duration - ha - hb), total = Math.round((ha + core + hb) * SR);
  let [L, R] = D.copyArrays(out);
  if (L.length !== total) { const l = new Float32Array(total), r = new Float32Array(total); l.set(L.subarray(0, total)); r.set(R.subarray(0, total)); L = l; R = r; }
  const blend = (at, orig, rev) => { const [ol, or] = D.chans(orig), n = ol.length; for (let i = 0; i < n; i++) { let u = (i + 0.5) / n; if (rev) u = 1 - u; const g = Math.sin(u * Math.PI / 2) ** 2, k = at + i; if (k < 0 || k >= L.length) continue; L[k] = L[k] * g + ol[i] * (1 - g); R[k] = R[k] * g + or[i] * (1 - g); } };
  if (ha) blend(0, P.renderTrackRange(track, a - ha, a + ha), false);
  if (hb) blend(total - Math.round(2 * hb * SR), P.renderTrackRange(track, b - hb, b + hb), true);
  const delta = core - (b - a);
  P.removeRange(track, q(a - ha), q(b + hb), false);
  if (Math.abs(delta) > 1e-6) for (const c of track.clips) if (c.start >= b + hb - 0.0005) c.start = q(c.start + delta);
  if (Math.abs(delta) > 1e-6) { const m = [{ a: 0, b: a, to: 0, k: 1 }, { a, b, to: a, k: core / (b - a) }, { a: b, b: end + 1, to: a + core, k: 1 }]; track.env = track.env.map(p => ({ ...p, t: P.mapTime(m, p.t) ?? p.t })); }
  const c = P.addClip(track, P.addBuffer(D.fromArrays(L, R)), q(a - ha), opts.name || track.name);
  if (ha || hb) c.j = 1;
  return delta;
};
// Apply sound processing to the song tracks; anything that changes length moves counts, sections and effects with it
P.applyTargets = async function (a, b, fn, opts = {}) {
  const tracks = opts.tracks || P.songTracks(); a = q(a); b = q(b);
  const end = P.end();
  let delta = null;
  for (const t of tracks) { const d = await P.applyToRange(t, a, b, fn, opts); if (d !== null && delta === null) delta = d; }
  if (delta === null) return 0;
  if (Math.abs(delta) > 1e-6) {
    const segs = [{ a: 0, b: a, to: 0, k: 1 }, { a, b, to: a, k: (b - a + delta) / (b - a) }, { a: b, b: Math.max(end, b) + 1, to: b + delta, k: 1 }].filter(s => s.b > s.a);
    for (const t of P.S.tracks) if (!tracks.includes(t) && (t.kind !== 'audio' || !P.targets.length)) for (const c of t.clips) { const m = P.mapTime(segs, c.start); if (m != null) c.start = q(m); }
    P.remap(segs);
  }
  return delta;
};
P.normRange = function (a, b) {
  const end = P.end();
  a = Math.max(0, Math.min(a, end)); b = Math.max(0, Math.min(b, end));
  if (b < a) [a, b] = [b, a];
  return [a, b];
};
P.selOrAll = function () {
  if (P.sel.b - P.sel.a > 0.01) return P.normRange(P.sel.a, P.sel.b);
  return [0, P.end()];
};

// ---------- Rendering ----------
function envAt(env, t) {
  if (!env.length) return 1;
  if (t <= env[0].t) return env[0].g;
  for (let i = 1; i < env.length; i++) if (t <= env[i].t) {
    const p = env[i - 1], q = env[i]; return p.g + (q.g - p.g) * (t - p.t) / Math.max(1e-6, q.t - p.t);
  }
  return env[env.length - 1].g;
}
P.envAt = envAt;
function audibleTracks() {
  const solo = P.S.tracks.some(t => t.solo);
  return P.S.tracks.filter(t => !t.mute && (!solo || t.solo));
}
function buildGraph(ctx, dest, from, when, until, live, only) {
  const nodes = [];
  for (const t of (only || (live ? P.S.tracks : audibleTracks()))) {
    const g = ctx.createGain(), v = ctx.createGain(), pan = ctx.createStereoPanner(); pan.pan.value = t.pan || 0;
    v.gain.value = live && !audibleTracks().includes(t) ? 0 : t.vol;
    g.connect(v); v.connect(pan); pan.connect(dest);
    if (live) (live[t.id] = live[t.id] || []).push({ v, pan });
    const env = (t.env || []).slice().sort((x, y) => x.t - y.t);
    g.gain.setValueAtTime(envAt(env, from), when);
    for (const p of env) if (p.t > from) g.gain.linearRampToValueAtTime(p.g, when + (p.t - from));
    const clips = t.clips.slice().sort((x, y) => x.start - y.start);
    clips.forEach((c, i) => {
      const ce = P.clipEnd(c);
      if (ce <= from || (until != null && c.start >= until)) return;
      const s = ctx.createBufferSource(); s.buffer = P.buf(c.buf);
      const startIn = Math.max(0, from - c.start), delay = Math.max(0, c.start - from);
      let dur = c.dur - startIn; if (until != null) dur = Math.min(dur, until - Math.max(from, c.start));
      if (dur <= 0) return;
      // seamless where pieces belong together; a tiny fade (no click) where they don't
      const glued = (x, y) => x && y && Math.abs(P.clipEnd(x) - y.start) < 0.0006 && (x.j || y.j || (x.buf === y.buf && Math.abs(x.off + x.dur - y.off) < 0.0006));
      const fe = Math.min(0.003, dur / 4), cg = ctx.createGain(), t0 = when + delay;
      if (!glued(clips[i - 1], c) || startIn > 0) { cg.gain.setValueAtTime(0, t0); cg.gain.linearRampToValueAtTime(1, t0 + fe); } else cg.gain.setValueAtTime(1, t0);
      if (!glued(c, clips[i + 1]) && ce <= (until == null ? Infinity : until)) { cg.gain.setValueAtTime(1, t0 + dur - fe); cg.gain.linearRampToValueAtTime(0, t0 + dur); }
      s.connect(cg); cg.connect(g);
      s.start(t0, c.off + startIn, dur);
      nodes.push(s);
    });
  }
  return nodes;
}
P.renderMix = async function (a = 0, b = null, only = null) {
  b = b == null ? P.end() : b;
  const len = Math.max(1, Math.round((b - a) * SR));
  const ctx = new OfflineAudioContext(2, len, SR);
  const master = ctx.createGain(); master.gain.value = 1; master.connect(ctx.destination);
  buildGraph(ctx, master, a, 0, b, null, only);
  return await ctx.startRendering();
};

// ---------- Playback ----------
const pb = { ctx: null, master: null, analyser: null, nodes: [], live: {}, playing: false, t0: 0, from: 0, next: null, volume: 1, speed: 1, mode: 'ctx', st: null, stVer: '', job: 0 };
P.pb = pb;
P.ensureCtx = function () {
  if (!pb.ctx) {
    pb.ctx = new AudioContext({ sampleRate: SR, latencyHint: 'interactive' });
    pb.master = pb.ctx.createGain(); pb.master.gain.value = pb.volume;
    pb.analyser = pb.ctx.createAnalyser(); pb.analyser.fftSize = 2048;
    pb.master.connect(pb.analyser); pb.analyser.connect(pb.ctx.destination);
  }
  if (pb.ctx.state === 'suspended') pb.ctx.resume();
  return pb.ctx;
};
P.decode = async function (arrayBuffer) {
  const ctx = P.ensureCtx();
  const b = await ctx.decodeAudioData(arrayBuffer.slice ? arrayBuffer.slice(0) : arrayBuffer);
  return D.toStereo(b);
};
P.isPlaying = () => pb.playing;
P.position = function () {
  if (!pb.playing) return P.playhead;
  const L = P.S.loop;
  if (pb.mode === 'st') {
    let p = pb.from + Math.max(0, pb.ctx.currentTime - pb.t0) * pb.speed;
    if (pb.loop && p >= L.b) p = L.a + (p - L.a) % (L.b - L.a);
    return p;
  }
  return pb.from + Math.max(0, pb.ctx.currentTime - pb.t0);
};
P.setVolume = function (v) { pb.volume = v; if (pb.master) pb.master.gain.setTargetAtTime(v, pb.ctx.currentTime, 0.01); };
P.setSpeed = function (s) { const was = pb.playing, pos = P.position(); if (was) P.stop(true); pb.speed = s; P.playhead = pos; if (was) P.play(pos); };
const loopOn = () => P.S.loop.on && P.S.loop.b - P.S.loop.a > 0.2;
P.play = async function (from) {
  if (from == null) from = P.playhead;
  const end = P.end(); if (end <= 0) return;
  if (from >= end - 0.02) from = 0;
  P.stop(true);
  const job = ++pb.job, ctx = P.ensureCtx(), L = P.S.loop, looping = loopOn() && from < L.b;
  if (loopOn() && from >= L.b) from = L.a;
  if (pb.speed !== 1) {
    // practice speed: studio-quality slow-down while playing, same key, loops without a gap
    const ver = hist.idx + ':' + hist.stack.length + ':' + (hist.stack[hist.idx] || {}).time + JSON.stringify(P.S.tracks.map(t => [t.mute, t.solo, t.vol, t.pan]));
    if (!pb.st || pb.stVer !== ver) {
      P.emit('busy:Getting practice speed ready…');
      try {
        const mix = await P.renderMix(0, end);
        if (pb.st) { try { pb.st.disconnect(); } catch (e) { /* gone */ } pb.st = null; }
        const st = await SignalsmithStretch(ctx, { numberOfInputs: 0, outputChannelCount: [2] }), n = mix.length + SR, l = new Float32Array(n), r = new Float32Array(n), [ml, mr] = D.chans(mix);
        l.set(ml); r.set(mr); await st.addBuffers([l, r]); st.connect(pb.master); pb.st = st; pb.stVer = ver;
      } catch (e) { console.error(e); pb.stVer = ''; pb.st = null; }
      P.emit('busy:');
      if (job !== pb.job) return;
      if (!pb.st) { pb.speed = 1; P.emit('speed'); return P.play(from); }
    }
    const at = ctx.currentTime + 0.15;
    pb.st.schedule({ output: at, active: true, input: from, rate: pb.speed, loopStart: looping || loopOn() ? L.a : 0, loopEnd: looping || loopOn() ? L.b : 0 });
    Object.assign(pb, { mode: 'st', t0: at, from, playing: true, loop: loopOn() });
    P.emit('transport'); return;
  }
  const when = Math.ceil((ctx.currentTime + 0.05) * SR) / SR;
  from = q(from);
  pb.live = {};
  pb.nodes = buildGraph(ctx, pb.master, from, when, loopOn() ? L.b : null, pb.live);
  Object.assign(pb, { mode: 'ctx', t0: when, from, playing: true, next: null, loop: loopOn() });
  P.emit('transport');
};
// change volume, balance, mute or solo while the music plays, without a hiccup
P.liveMix = function () {
  if (!pb.playing) return;
  if (pb.mode === 'st') { P.play(P.position()); return; }
  const on = audibleTracks();
  for (const t of P.S.tracks) for (const n of pb.live[t.id] || []) { n.v.gain.setTargetAtTime(on.includes(t) ? t.vol : 0, pb.ctx.currentTime, 0.015); n.pan.pan.setTargetAtTime(t.pan || 0, pb.ctx.currentTime, 0.015); }
};
P.stop = function (silent) {
  pb.job++;
  if (pb.playing) P.playhead = Math.max(0, Math.min(P.position(), P.end()));
  if (pb.st && pb.mode === 'st') { try { pb.st.schedule({ output: pb.ctx.currentTime, active: false }); } catch (e) { /* not started */ } }
  for (const n of pb.nodes) { try { n.stop(); } catch (e) { /* already stopped */ } }
  pb.nodes = []; pb.next = null; pb.playing = false;
  if (!silent) P.emit('transport');
};
P.toggle = function () { if (pb.playing) P.stop(); else P.play(); };
P.seek = function (t) {
  t = Math.max(0, Math.min(t, Math.max(P.end(), 0)));
  const was = pb.playing;
  if (was) { P.stop(true); P.playhead = t; P.play(t); } else { P.playhead = t; }
  P.emit('seek');
};
// called each animation frame
P.tick = function () {
  if (!pb.playing) return;
  const now = pb.ctx.currentTime, L = P.S.loop;
  if (pb.mode === 'ctx' && pb.loop) {
    const span = L.b - L.a;
    if (!pb.next && pb.t0 + (L.b - pb.from) - now < 0.5) { // line up the next pass exactly on the beat
      const at = Math.round((pb.t0 + (L.b - pb.from)) * SR) / SR;
      pb.nodes.push(...buildGraph(pb.ctx, pb.master, q(L.a), at, L.b, pb.live)); pb.next = at;
    }
    if (pb.next && now >= pb.next) { pb.t0 = pb.next; pb.from = L.a; pb.next = null; if (pb.nodes.length > 400) pb.nodes = pb.nodes.slice(-200); }
    void span; return;
  }
  if (!pb.loop && P.position() >= P.end() + 0.05) { P.stop(true); P.playhead = 0; P.emit('transport'); }
};
P.meter = function () {
  if (!pb.analyser || !pb.playing) return 0;
  const a = new Float32Array(pb.analyser.fftSize);
  pb.analyser.getFloatTimeDomainData(a);
  let p = 0; for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i]));
  return p;
};
P.refreshPlayback = function () { if (pb.playing) { const pos = P.position(); P.play(Math.min(pos, P.end())); } };

// ---------- Project file (.wavly) ----------
P.serialize = async function (onProgress) {
  const used = new Set(); P.S.tracks.forEach(t => t.clips.forEach(c => used.add(c.buf)));
  const table = []; let off = 0;
  for (const id of used) { const b = P.buf(id); table.push({ id, len: b.length, off }); off += b.length * 4; }
  const header = new TextEncoder().encode(JSON.stringify({ app: 'Wavly', fmt: 1, state: P.S, buffers: table }));
  const out = new Uint8Array(10 + header.length + off);
  out.set(new TextEncoder().encode('WAVLY1'), 0);
  new DataView(out.buffer).setUint32(6, header.length, true);
  out.set(header, 10);
  const v = new DataView(out.buffer);
  let o = 10 + header.length, k = 0;
  for (const tb of table) {
    const [L, R] = D.chans(P.buf(tb.id));
    for (let i = 0; i < tb.len; i++) {
      v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767))), true);
      v.setInt16(o + 2, Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767))), true);
      o += 4;
    }
    if (onProgress) onProgress(++k / table.length);
    await D.tick();
  }
  return out;
};
P.deserialize = async function (bytes) {
  const magic = new TextDecoder().decode(bytes.subarray(0, 6));
  if (magic !== 'WAVLY1') throw new Error('This is not a Wavly project file.');
  const hl = new DataView(bytes.buffer, bytes.byteOffset).getUint32(6, true);
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(10, 10 + hl)));
  const base = 10 + hl;
  P.buffers.clear();
  const v = new DataView(bytes.buffer, bytes.byteOffset);
  for (const tb of meta.buffers) {
    const L = new Float32Array(tb.len), R = new Float32Array(tb.len);
    let o = base + tb.off;
    for (let i = 0; i < tb.len; i++) { L[i] = v.getInt16(o, true) / 32767; R[i] = v.getInt16(o + 2, true) / 32767; o += 4; }
    P.buffers.set(tb.id, D.fromArrays(L, R));
    await D.tick();
  }
  P.S = Object.assign(P.blank(), meta.state);
  if (P.S.beat && !P.S.beat.t) P.S.beat = null; // made with an older Wavly: listen again
  P.sel = { a: 0, b: 0 }; P.targets = []; P.playhead = 0;
  P.resetHistory('Opened project');
  P.setDirty(false);
  P.emit('load');
};
P.newProject = function () {
  P.stop(true);
  P.buffers.clear();
  P.S = P.blank();
  P.sel = { a: 0, b: 0 }; P.targets = []; P.playhead = 0; P.clipboard = null;
  P.resetHistory('New project');
  P.setDirty(false);
  P.emit('load');
};

// ---------- Clipboard ----------
P.copyRange = function (a, b) {
  const tracks = P.targetTracks().map(t => {
    const clips = [];
    for (const c of t.clips) {
      const cs = Math.max(a, c.start), ce = Math.min(b, P.clipEnd(c));
      if (ce <= cs) continue;
      clips.push({ buf: c.buf, off: c.off + (cs - c.start), dur: ce - cs, rel: cs - a, name: c.name });
    }
    return { id: t.id, clips };
  });
  P.clipboard = { dur: b - a, tracks };
};
P.paste = function (at) {
  const cb = P.clipboard; if (!cb) return false;
  const targets = P.targetTracks();
  cb.tracks.forEach((ct, i) => {
    let t = P.track(ct.id);
    if (!t || (P.targets.length && !P.targets.includes(t.id))) t = targets[Math.min(i, targets.length - 1)];
    if (!t) t = P.addTrack('Pasted');
    P.insertGap(t, at, cb.dur);
    for (const c of ct.clips) t.clips.push({ id: nid('c'), buf: c.buf, off: c.off, dur: c.dur, start: at + c.rel, name: c.name });
    t.clips.sort((x, y) => x.start - y.start);
  });
  P.remap([{ a: 0, b: at, to: 0, k: 1 }, { a: at, b: 1e6, to: at + cb.dur, k: 1 }]);
  return true;
};

P.nid = nid;
P.TRACK_COLORS = TRACK_COLORS;
window.Project = P;
})();
