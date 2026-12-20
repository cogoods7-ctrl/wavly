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
  return { name: 'Untitled', tracks: [], markers: [], beat: null, loop: { on: false, a: 0, b: 0 }, version: 1 };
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
P.commit = function (label) {
  hist.stack = hist.stack.slice(0, hist.idx + 1);
  hist.stack.push({ label, state: snapshot(), time: Date.now() });
  if (hist.stack.length > hist.max) hist.stack.shift();
  hist.idx = hist.stack.length - 1;
  P.setDirty(true);
  P.gc();
  P.emit('change');
};
P.jump = function (i) {
  if (i < 0 || i >= hist.stack.length) return false;
  hist.idx = i;
  P.S = JSON.parse(hist.stack[i].state);
  P.targets = P.targets.filter(id => P.S.tracks.some(t => t.id === id));
  P.setDirty(true);
  P.emit('change');
  return true;
};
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
  const c = { id: nid('c'), buf: bufId, off: 0, dur: b.duration, start: Math.max(0, start), name: name || track.name };
  track.clips.push(c);
  track.clips.sort((x, y) => x.start - y.start);
  return c;
};
// tracks an operation applies to
P.targetTracks = function () {
  const t = P.S.tracks.filter(t => P.targets.includes(t.id));
  return t.length ? t : P.S.tracks.filter(t => t.clips.length || t.kind === 'audio');
};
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
P.shiftMarkers = function (t, delta, removeA, removeB) {
  P.S.markers = P.S.markers.filter(m => !(removeA != null && m.t > removeA && m.t < removeB));
  for (const m of P.S.markers) if (m.t >= t) m.t = Math.max(0, m.t + delta);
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
  const src = P.renderTrackRange(track, a, b);
  const out = await fn(src);
  if (!out) return null;
  const delta = out.duration - (b - a);
  P.removeRange(track, a, b, false);
  if (Math.abs(delta) > 1e-6) P.shiftAfter(track, b, delta);
  if (out.length > 1) {
    const id = P.addBuffer(out);
    const c = P.addClip(track, id, a, opts.name || track.name);
    c.dur = out.duration;
  }
  return delta;
};
// convenience: apply fn to [a,b) on all target tracks; returns delta of first track
P.applyTargets = async function (a, b, fn, opts = {}) {
  const tracks = P.targetTracks();
  let delta = null;
  const skipped = [];
  for (const t of tracks) {
    const d = await P.applyToRange(t, a, b, fn, opts);
    if (d === null) skipped.push(t); else if (delta === null) delta = d;
  }
  delta = delta || 0;
  if (Math.abs(delta) > 1e-6) {
    for (const t of skipped) P.shiftAfter(t, b, delta);
    P.shiftMarkers(b, delta);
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
function buildGraph(ctx, dest, from, when, until) {
  const nodes = [];
  for (const t of audibleTracks()) {
    const g = ctx.createGain();
    const pan = ctx.createStereoPanner(); pan.pan.value = t.pan || 0;
    g.connect(pan); pan.connect(dest);
    const env = (t.env || []).slice().sort((x, y) => x.t - y.t);
    g.gain.setValueAtTime(t.vol * envAt(env, from), when);
    for (const p of env) if (p.t > from) g.gain.linearRampToValueAtTime(t.vol * p.g, when + (p.t - from));
    for (const c of t.clips) {
      const ce = P.clipEnd(c);
      if (ce <= from || (until != null && c.start >= until)) continue;
      const s = ctx.createBufferSource(); s.buffer = P.buf(c.buf);
      const startIn = Math.max(0, from - c.start);
      const delay = Math.max(0, c.start - from);
      const dur = c.dur - startIn;
      const cg = ctx.createGain();
      // tiny edge fades to prevent clicks at clip boundaries
      const fe = Math.min(0.003, dur / 4);
      cg.gain.setValueAtTime(0, when + delay);
      cg.gain.linearRampToValueAtTime(1, when + delay + fe);
      cg.gain.setValueAtTime(1, when + delay + dur - fe);
      cg.gain.linearRampToValueAtTime(0, when + delay + dur);
      s.connect(cg); cg.connect(g);
      s.start(when + delay, c.off + startIn, dur);
      nodes.push(s);
    }
  }
  return nodes;
}
P.renderMix = async function (a = 0, b = null) {
  b = b == null ? P.end() : b;
  const len = Math.max(1, Math.round((b - a) * SR));
  const ctx = new OfflineAudioContext(2, len, SR);
  const master = ctx.createGain(); master.gain.value = 1; master.connect(ctx.destination);
  buildGraph(ctx, master, a, 0, b);
  return await ctx.startRendering();
};

// ---------- Playback ----------
const pb = { ctx: null, master: null, analyser: null, nodes: [], playing: false, t0: 0, from: 0, volume: 1, audioEl: null, speed: 1, mode: 'ctx', renderVer: -1, url: null };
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
  if (pb.mode === 'el') return pb.audioEl ? pb.audioEl.currentTime : P.playhead;
  return pb.from + (pb.ctx.currentTime - pb.t0);
};
P.setVolume = function (v) { pb.volume = v; if (pb.master) pb.master.gain.value = v; if (pb.audioEl) pb.audioEl.volume = Math.min(1, v); };
P.setSpeed = function (s) { const was = pb.playing; const pos = P.position(); if (was) P.stop(true); pb.speed = s; P.playhead = pos; if (was) P.play(pos); };
let renderStamp = 0;
P.play = async function (from) {
  if (from == null) from = P.playhead;
  const end = P.end();
  if (end <= 0) return;
  if (from >= end - 0.02) from = 0;
  P.stop(true);
  const ctx = P.ensureCtx();
  if (pb.speed !== 1) {
    // practice speed: pitch-preserving playback through an <audio> element
    pb.mode = 'el';
    const ver = hist.idx + ':' + hist.stack.length + ':' + JSON.stringify(P.S.tracks.map(t => [t.mute, t.solo, t.vol, t.pan]));
    if (pb.renderVer !== ver || !pb.url) {
      P.emit('busy:Preparing practice playback…');
      const mix = await P.renderMix(0, end);
      if (pb.url) URL.revokeObjectURL(pb.url);
      pb.url = URL.createObjectURL(new Blob([D.encodeWav(mix, 16)], { type: 'audio/wav' }));
      pb.renderVer = ver;
      P.emit('busy:');
    }
    if (!pb.audioEl) { pb.audioEl = new Audio(); pb.audioEl.preservesPitch = true; }
    const el = pb.audioEl;
    if (el.src !== pb.url) el.src = pb.url;
    el.preservesPitch = true;
    el.volume = Math.min(1, pb.volume);
    el.playbackRate = pb.speed;
    await new Promise(r => { if (el.readyState >= 1) r(); else el.onloadedmetadata = () => r(); });
    el.currentTime = from;
    pb.playing = true;
    await el.play();
    el.onended = () => { pb.playing = false; P.playhead = 0; P.emit('transport'); };
    P.emit('transport');
    return;
  }
  pb.mode = 'ctx';
  const when = ctx.currentTime + 0.04;
  pb.nodes = buildGraph(ctx, pb.master, from, when);
  pb.t0 = when; pb.from = from; pb.playing = true;
  renderStamp++;
  P.emit('transport');
};
P.stop = function (silent) {
  if (pb.mode === 'el' && pb.audioEl) { pb.audioEl.pause(); }
  for (const n of pb.nodes) { try { n.stop(); } catch (e) { /* already stopped */ } }
  pb.nodes = [];
  if (pb.playing) P.playhead = Math.max(0, P.position());
  pb.playing = false;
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
  const pos = P.position();
  const L = P.S.loop;
  if (L.on && L.b - L.a > 0.2 && pos >= L.b) { P.play(L.a); return; }
  if (pos >= P.end() + 0.05 && pb.mode === 'ctx') { P.stop(true); P.playhead = 0; P.emit('transport'); }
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
  P.S = meta.state;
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
  P.shiftMarkers(at, cb.dur);
  return true;
};

P.nid = nid;
P.TRACK_COLORS = TRACK_COLORS;
window.Project = P;
})();
