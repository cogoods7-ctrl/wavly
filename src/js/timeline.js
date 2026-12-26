/* Wavly — timeline: waveforms, 8-count grid, selection, clip moves, volume lines, ruler, overview */
(function () {
'use strict';
const P = window.Project, O = window.Ops, A = window.Analysis, D = window.DSP, SR = D.SR;
const T = {};
const H = 112;               // lane height
const STRIP = 18;            // clip title strip
T.H = H;
T.view = { start: 0, pps: 40 };
T.opts = { snap: false, counts: true, env: false };
T.onContext = null; T.onChange = null; T.onSelect = null;
let lanes, lctx, ruler, rctx, ov, octx, box, scroll;
let W = 800, LH = 400, dpr = 1;
let need = true;
T.invalidate = () => { need = true; };

// ---------- Peaks ----------
const peakCache = new Map();
function peaks(id) {
  let p = peakCache.get(id); if (p) return p;
  const b = P.buf(id); if (!b) return null;
  const [L, R] = D.chans(b), n = L.length;
  const levels = [];
  let spb = 64, nb = Math.ceil(n / spb);
  let mn = new Float32Array(nb), mx = new Float32Array(nb);
  for (let i = 0; i < nb; i++) {
    let lo = 1, hi = -1;
    const e = Math.min(n, (i + 1) * spb);
    for (let j = i * spb; j < e; j++) { const v = (L[j] + R[j]) * 0.5; if (v < lo) lo = v; if (v > hi) hi = v; }
    mn[i] = lo; mx[i] = hi;
  }
  levels.push({ spb, mn, mx });
  while (nb > 32) {
    const f = 8, nb2 = Math.ceil(nb / f), mn2 = new Float32Array(nb2), mx2 = new Float32Array(nb2);
    for (let i = 0; i < nb2; i++) {
      let lo = 1, hi = -1; const e = Math.min(nb, (i + 1) * f);
      for (let j = i * f; j < e; j++) { if (mn[j] < lo) lo = mn[j]; if (mx[j] > hi) hi = mx[j]; }
      mn2[i] = lo; mx2[i] = hi;
    }
    spb *= f; nb = nb2; mn = mn2; mx = mx2;
    levels.push({ spb, mn, mx });
  }
  p = { levels, n };
  peakCache.set(id, p);
  return p;
}
T.prunePeaks = function () { for (const k of peakCache.keys()) if (!P.buffers.has(k)) peakCache.delete(k); };
function rangePeak(pk, s0, s1) {
  const spp = s1 - s0;
  let lv = pk.levels[0];
  for (const l of pk.levels) if (l.spb <= spp) lv = l;
  const i0 = Math.max(0, Math.floor(s0 / lv.spb)), i1 = Math.min(lv.mn.length, Math.max(i0 + 1, Math.ceil(s1 / lv.spb)));
  let lo = 1, hi = -1;
  for (let i = i0; i < i1; i++) { if (lv.mn[i] < lo) lo = lv.mn[i]; if (lv.mx[i] > hi) hi = lv.mx[i]; }
  return hi < lo ? [0, 0] : [lo, hi];
}

// ---------- Coordinates ----------
const x2t = x => T.view.start + x / T.view.pps;
const t2x = t => (t - T.view.start) * T.view.pps;
T.x2t = x2t; T.t2x = t2x;
function snapT(t, px = 10) {
  if (!T.opts.snap || !P.S.beat) return t;
  const bt = P.S.beat.t[A.nearestBeat(P.S.beat, t)];
  return bt != null && Math.abs(t2x(bt) - t2x(t)) <= px ? Math.max(0, bt) : t;
}
T.snapT = snapT;

// ---------- Setup ----------
T.init = function () {
  lanes = document.getElementById('lanes'); lctx = lanes.getContext('2d');
  ruler = document.getElementById('ruler'); rctx = ruler.getContext('2d');
  ov = document.getElementById('overview'); octx = ov.getContext('2d');
  box = document.getElementById('lanesBox'); scroll = document.getElementById('lanesScroll');
  new ResizeObserver(() => T.resize()).observe(box);
  new ResizeObserver(() => T.resize()).observe(scroll);
  bindLanes(); bindRuler(); bindOverview();
  T.resize();
};
T.resize = function () {
  dpr = window.devicePixelRatio || 1;
  W = Math.max(100, box.clientWidth);
  const nT = Math.max(1, P.S.tracks.length);
  LH = Math.max(scroll.clientHeight, nT * H);
  box.style.height = LH + 'px';
  for (const [c, w, h] of [[lanes, W, LH], [ruler, W, RH], [ov, W, 34]]) {
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    c.style.width = w + 'px'; c.style.height = h + 'px';
  }
  ovCache = null;
  need = true;
};
T.width = () => W;
T.fit = function () {
  const end = P.end();
  T.view.pps = Math.max(1, (W - 20) / Math.max(10, end * 1.02));
  T.view.start = 0;
  need = true;
};
T.zoom = function (f, anchorX) {
  if (anchorX == null) anchorX = Math.max(0, Math.min(W, t2x(P.position())));
  if (anchorX < 0 || anchorX > W) anchorX = W / 2;
  const t = x2t(anchorX);
  T.view.pps = Math.max(0.5, Math.min(6000, T.view.pps * f));
  T.view.start = Math.max(0, t - anchorX / T.view.pps);
  need = true;
};
T.scrollBy = function (dt) { T.view.start = Math.max(0, Math.min(Math.max(0, P.end() - W / T.view.pps * 0.5), T.view.start + dt)); need = true; };
T.ensureVisible = function (t) {
  const vis = W / T.view.pps;
  if (t > T.view.start + vis * 0.94) { T.view.start = t - vis * 0.08; need = true; }
  else if (t < T.view.start) { T.view.start = Math.max(0, t - vis * 0.08); need = true; }
};
function laneAt(y) { const i = Math.floor(y / H); return i >= 0 && i < P.S.tracks.length ? i : -1; }

// ---------- Drawing ----------
function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function roundRect(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
T.draw = function (force) {
  if (!lanes) return;
  if (!need && !force && !P.isPlaying() && !drag) return;
  need = false;
  drawLanes(); drawRuler(); drawOverview();
};
const phraseCache = new WeakMap(); // which 8-count each beat belongs to
function phrases(b) { let p = phraseCache.get(b); if (!p) { let n = 0; p = b.c.map(c => c === 1 ? ++n : n); phraseCache.set(b, p); } return p; }
T.phraseOf = k => phrases(P.S.beat)[k];
function beatsInView() {
  const b = P.S.beat; if (!b) return [];
  const t0 = x2t(-20), t1 = x2t(W), ph = phrases(b), out = [];
  let k = Math.max(0, A.nearestBeat(b, t0) - 1);
  for (; k < b.t.length && b.t[k] <= t1; k++) if (b.t[k] >= t0) out.push({ t: b.t[k], count: b.c[k], k, phrase: ph[k] });
  return out;
}
function drawLanes() {
  const c = lctx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, LH);
  const tracks = P.S.tracks;
  const pps = T.view.pps;
  // lane backgrounds
  tracks.forEach((t, i) => {
    const y = i * H;
    c.fillStyle = P.targets.includes(t.id) ? '#0b1516' : (i % 2 ? '#0a0e10' : '#090c0e');
    c.fillRect(0, y, W, H);
    c.fillStyle = '#141d21'; c.fillRect(0, y + H - 1, W, 1);
  });
  if (!tracks.length) { c.fillStyle = '#090c0e'; c.fillRect(0, 0, W, LH); }
  // beat grid
  if (T.opts.counts && P.S.beat) {
    const bv = beatsInView();
    const spacing = P.S.beat.period * pps;
    const phrasePx = spacing * 8;
    const every = phrasePx >= 28 ? 1 : phrasePx >= 7 ? 4 : 16;
    const a1 = phrasePx >= 28 ? 0.22 : 0.13;
    for (const b of bv) {
      const x = Math.round(t2x(b.t)) + 0.5;
      if (b.count === 1) {
        const ph = b.phrase - 1;
        if (((ph % every) + every) % every) continue;
        c.fillStyle = `rgba(46,230,201,${a1})`; c.fillRect(x - 0.5, 0, 1, LH);
      }
      else if (spacing > 7) { c.fillStyle = b.count === 5 ? 'rgba(255,255,255,.075)' : 'rgba(255,255,255,.03)'; c.fillRect(x - 0.5, 0, 1, LH); }
    }
  }
  // loop region
  const L = P.S.loop;
  if (L.on && L.b > L.a) { c.fillStyle = 'rgba(255,191,71,.05)'; c.fillRect(t2x(L.a), 0, (L.b - L.a) * pps, LH); }
  // clips
  tracks.forEach((t, i) => {
    const y = i * H + 5, h = H - 10;
    const dim = t.mute || (tracks.some(x => x.solo) && !t.solo);
    const glued = (p, q) => p && q && Math.abs(P.clipEnd(p) - q.start) < 0.001 && (p.j || q.j || p.buf === q.buf && Math.abs(p.off + p.dur - q.off) < 0.001);
    for (let ci = 0; ci < t.clips.length; ci++) {
      const cl = t.clips[ci], gl = glued(t.clips[ci - 1], cl), gr = glued(cl, t.clips[ci + 1]);
      const x0 = t2x(cl.start), x1 = t2x(cl.start + cl.dur);
      if (x1 < -2 || x0 > W + 2) continue;
      const sel = drag && drag.type === 'clip' && drag.clip === cl;
      c.save();
      c.globalAlpha = dim ? 0.38 : 1;
      roundRect(c, x0 + (gl ? -8 : 0.5), y + 0.5, Math.max(1, x1 - x0 - 1 + (gl ? 8 : 0) + (gr ? 9 : 0)), h - 1, 7); if (gl || gr) { c.save(); c.beginPath(); c.rect(x0, y, x1 - x0, h); c.clip(); roundRect(c, x0 + (gl ? -8 : 0.5), y + 0.5, Math.max(1, x1 - x0 - 1 + (gl ? 8 : 0) + (gr ? 9 : 0)), h - 1, 7); }
      c.fillStyle = hexA(t.color, 0.09); c.fill();
      c.strokeStyle = hexA(t.color, sel ? 0.95 : 0.38); c.lineWidth = sel ? 1.5 : 1; c.stroke(); if (gl || gr) { c.restore(); c.beginPath(); c.rect(x0, y, x1 - x0, h); }
      c.clip();
      // title strip
      c.fillStyle = hexA(t.color, 0.16); c.fillRect(x0, y, x1 - x0, STRIP);
      if (x1 - x0 > 30 && !gl) {
        c.fillStyle = hexA(t.color, 0.95); c.font = '600 11px "Segoe UI", system-ui, sans-serif';
        c.fillText(cl.name || t.name, Math.max(x0, 0) + 8, y + 13);
      }
      // waveform
      const pk = peaks(cl.buf);
      if (pk) {
        const mid = y + STRIP + (h - STRIP) / 2, amp = (h - STRIP) / 2 - 3;
        const xs = Math.max(0, Math.floor(x0)), xe = Math.min(W, Math.ceil(x1));
        const spp = SR / pps;
        c.fillStyle = hexA(t.color, 0.85);
        for (let x = xs; x < xe; x++) {
          const tt = x2t(x);
          const s0 = (cl.off + (tt - cl.start)) * SR;
          const [lo, hi] = rangePeak(pk, s0, s0 + spp);
          const yt = mid - hi * amp, yb = mid - lo * amp;
          c.fillRect(x, yt, 1, Math.max(1, yb - yt));
        }
        c.fillStyle = hexA(t.color, 0.18); c.fillRect(xs, mid, xe - xs, 1);
      }
      c.restore();
    }
    // envelope
    if (t.env.length || T.opts.env) {
      const env = t.env.slice().sort((a, b) => a.t - b.t);
      const top = i * H + 5 + STRIP, hh = H - 10 - STRIP;
      const gy = g => top + hh - (g / 1.5) * hh;
      c.strokeStyle = T.opts.env ? '#ffbf47' : 'rgba(255,191,71,.6)'; c.lineWidth = 1.5;
      c.beginPath();
      if (!env.length) { c.moveTo(0, gy(1)); c.lineTo(W, gy(1)); }
      else {
        c.moveTo(0, gy(env[0].g));
        for (const p of env) c.lineTo(t2x(p.t), gy(p.g));
        c.lineTo(W, gy(env[env.length - 1].g));
      }
      c.stroke();
      c.fillStyle = '#ffbf47';
      for (const p of env) { c.beginPath(); c.arc(t2x(p.t), gy(p.g), 4, 0, Math.PI * 2); c.fill(); }
    }
  });
  // selection
  const s = P.sel;
  if (s.b - s.a > 0.0005) {
    const xa = t2x(s.a), xb = t2x(s.b);
    tracks.forEach((t, i) => {
      const tg = !P.targets.length || P.targets.includes(t.id);
      c.fillStyle = tg ? 'rgba(46,230,201,.14)' : 'rgba(46,230,201,.04)';
      c.fillRect(xa, i * H, xb - xa, H);
    });
    c.fillStyle = '#2ee6c9'; c.fillRect(Math.round(xa), 0, 1, LH); c.fillRect(Math.round(xb), 0, 1, LH);
  }
  // markers
  c.setLineDash([3, 4]);
  for (const m of P.S.markers) {
    const x = Math.round(t2x(m.t)) + 0.5; if (x < 0 || x > W) continue;
    c.strokeStyle = 'rgba(255,191,71,.55)'; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, LH); c.stroke();
  }
  c.setLineDash([]);
  // playhead
  const px = Math.round(t2x(P.position())) + 0.5;
  if (px >= 0 && px <= W) {
    c.fillStyle = '#ffffff'; c.fillRect(px - 0.5, 0, 1.5, LH);
    c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(px - 3, 0, 6, LH);
  }
}
function niceStep(pps) {
  const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  for (const s of steps) if (s * pps >= 80) return s;
  return 600;
}
const MAP = 26, RH = MAP + 26;
const SEC = { intro: '#7f9bd6', verse: '#4fb6c9', chorus: '#2ee6c9', bridge: '#b79bff', ending: '#8fa3ad', part: '#ffbf47' };
T.secColor = s => SEC[s.type] || SEC.part;
let hoverSec = null;
function drawMap(c) {
  c.font = '600 11.5px "Segoe UI", system-ui, sans-serif';
  if (!P.S.sections.length) { if (P.hasAudio()) { c.fillStyle = '#5d7470'; c.fillText(P.S.beat ? '' : 'Listening to the song…', 10, 17); } return; }
  for (const s of P.S.sections) {
    const a = t2x(s.a), b = t2x(s.b); if (b < 0 || a > W) continue;
    const on = Math.abs(P.sel.a - s.a) < 0.05 && Math.abs(P.sel.b - s.b) < 0.05, col = T.secColor(s);
    roundRect(c, a + 1, 3, Math.max(3, b - a - 2), MAP - 6, 5);
    c.fillStyle = hexA(col, on ? 0.95 : hoverSec === s ? 0.42 : 0.24); c.fill();
    const x0 = Math.max(a, 0), w = Math.min(b, W) - x0 - 14; if (w < 16) continue;
    const full = window.Ops.secName(s, false), txt = c.measureText(full).width <= w ? full : full.replace(/[^A-Z0-9]/g, '');
    if (c.measureText(txt).width <= w + 6) { c.fillStyle = on ? '#03231f' : col; c.fillText(txt, x0 + 8, 17); }
  }
}
T.sectionAt = (x) => { const t = x2t(x); return P.S.sections.find(s => t >= s.a && t < s.b) || null; };
function drawRuler() {
  const c = rctx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, RH);
  c.fillStyle = '#0c1114'; c.fillRect(0, 0, W, RH);
  drawMap(c);
  c.translate(0, MAP);
  const pps = T.view.pps;
  const step = niceStep(pps), minor = step / (step >= 1 && step % 5 === 0 ? 5 : 4);
  const t0 = Math.floor(x2t(0) / minor) * minor, t1 = x2t(W);
  c.font = '11.5px "Cascadia Mono", Consolas, monospace';
  const countsOn = T.opts.counts && P.S.beat;
  for (let t = Math.max(0, t0); t <= t1; t += minor) {
    const x = Math.round(t2x(t)) + 0.5;
    const major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
    c.fillStyle = major ? '#4a625e' : '#26363a';
    c.fillRect(x - 0.5, major ? 0 : 7, 1, major ? (countsOn ? 13 : 26) : 5);
    if (major) { c.fillStyle = '#8ca6a2'; c.fillText(fmtRuler(t, step), x + 4, 10); }
  }
  if (countsOn) {
    const bv = beatsInView();
    const spacing = P.S.beat.period * pps;
    c.font = '600 10px "Segoe UI", system-ui, sans-serif';
    for (const b of bv) {
      const x = t2x(b.t);
      if (spacing >= 15) {
        c.fillStyle = b.count === 1 ? '#2ee6c9' : b.count === 5 ? '#cfe2df' : '#56706c';
        c.fillText(String(b.count), x - 3, 23);
      } else if (b.count === 1 && spacing * 8 >= 26) {
        c.fillStyle = '#2ee6c9'; c.fillText(String(b.phrase), x + 2, 23);
        c.fillRect(Math.round(x), 14, 1, 12);
      }
    }
  }
  const L = P.S.loop;
  if (L.on && L.b > L.a) { c.fillStyle = 'rgba(255,191,71,.85)'; c.fillRect(t2x(L.a), 0, (L.b - L.a) * pps, 3); }
  for (const m of P.S.markers) {
    const x = t2x(m.t); if (x < -100 || x > W) continue;
    c.fillStyle = '#ffbf47';
    c.beginPath(); c.moveTo(x, 13); c.lineTo(x + 5, 18); c.lineTo(x, 23); c.closePath(); c.fill();
    c.font = '600 10px "Segoe UI", sans-serif';
    const tw = c.measureText(m.name).width;
    c.fillStyle = 'rgba(12,17,20,.9)'; c.fillRect(x + 6, 13, tw + 6, 11);
    c.fillStyle = '#ffbf47'; c.fillText(m.name, x + 9, 22);
  }
  // cut marks from last smart cut
  const px = t2x(P.position());
  c.fillStyle = '#ffffff';
  c.beginPath(); c.moveTo(px - 5, 0); c.lineTo(px + 5, 0); c.lineTo(px, 7); c.closePath(); c.fill();
  c.fillRect(Math.round(px), 0, 1, 26);
}
function fmtRuler(t, step) {
  const m = Math.floor(t / 60), s = t - m * 60;
  const ss = step < 1 ? s.toFixed(step < 0.1 ? 2 : 1) : Math.round(s).toString();
  return m + ':' + (parseFloat(ss) < 10 ? '0' : '') + ss;
}
let ovCache = null, ovKey = '';
function drawOverview() {
  const c = octx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const end = Math.max(1, P.end());
  const key = P.history.idx + ':' + P.history.stack.length + ':' + W + ':' + P.S.tracks.length + ':' + P.S.tracks.map(t => t.clips.length + (t.mute ? 'm' : '')).join(',');
  if (!ovCache || key !== ovKey) {
    ovKey = key;
    ovCache = document.createElement('canvas');
    ovCache.width = Math.round(W * dpr); ovCache.height = Math.round(34 * dpr);
    const o = ovCache.getContext('2d'); o.setTransform(dpr, 0, 0, dpr, 0, 0);
    o.fillStyle = '#0c1114'; o.fillRect(0, 0, W, 34);
    const mid = 17, amp = 13;
    for (const t of P.S.tracks) {
      if (t.mute) continue;
      o.fillStyle = hexA(t.color, 0.55);
      for (const cl of t.clips) {
        const pk = peaks(cl.buf); if (!pk) continue;
        const xs = Math.floor(cl.start / end * W), xe = Math.ceil((cl.start + cl.dur) / end * W);
        const spp = end / W * SR;
        for (let x = xs; x < xe; x++) {
          const s0 = (cl.off + (x / W * end - cl.start)) * SR;
          const [lo, hi] = rangePeak(pk, Math.max(0, s0), Math.max(0, s0) + spp);
          o.fillRect(x, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp));
        }
      }
    }
  }
  c.clearRect(0, 0, W, 34);
  c.drawImage(ovCache, 0, 0, W, 34);
  if (!P.hasAudio()) return;
  const vx = T.view.start / end * W, vw = Math.max(6, (W / T.view.pps) / end * W);
  c.fillStyle = 'rgba(46,230,201,.08)'; c.fillRect(vx, 1, vw, 32);
  c.strokeStyle = 'rgba(46,230,201,.6)'; c.lineWidth = 1; c.strokeRect(vx + 0.5, 1.5, vw - 1, 31);
  const px = P.position() / end * W;
  c.fillStyle = '#fff'; c.fillRect(px, 0, 1, 34);
}

// ---------- Interaction ----------
let drag = null;
function pos(e, el) { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
function bindLanes() {
  lanes.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    const { x, y } = pos(e, lanes);
    const t = x2t(x), li = laneAt(y);
    const track = li >= 0 ? P.S.tracks[li] : null;
    // envelope editing
    if (T.opts.env && track) {
      const top = li * H + 5 + STRIP, hh = H - 10 - STRIP;
      const gy = g => top + hh - (g / 1.5) * hh;
      let pt = track.env.find(p => Math.abs(t2x(p.t) - x) < 7 && Math.abs(gy(p.g) - y) < 8);
      if (!pt) {
        const g = Math.max(0, Math.min(1.5, (top + hh - y) / hh * 1.5));
        if (!track.env.length) track.env.push({ t: 0, g: 1 });
        pt = { t: Math.max(0, t), g };
        track.env.push(pt);
        track.env.sort((a, b) => a.t - b.t);
      }
      drag = { type: 'env', track, pt, top, hh, moved: true };
      need = true; return;
    }
    // selection edges
    const s = P.sel;
    if (s.b - s.a > 0.001) {
      if (Math.abs(x - t2x(s.a)) < 6) { drag = { type: 'edge', which: 'a' }; return; }
      if (Math.abs(x - t2x(s.b)) < 6) { drag = { type: 'edge', which: 'b' }; return; }
    }
    // clip strip -> move clip
    if (track) {
      const yIn = y - li * H - 5;
      const cl = track.clips.slice().reverse().find(c => t >= c.start && t <= c.start + c.dur);
      if (cl && yIn >= 0 && yIn <= STRIP) {
        const run = [cl]; { const L = track.clips, k = L.indexOf(cl), g = (p, q) => p && q && Math.abs(P.clipEnd(p) - q.start) < 0.001 && (p.j || q.j); for (let i = k; g(L[i - 1], L[i]); i--) run.unshift(L[i - 1]); for (let i = k; g(L[i], L[i + 1]); i++) run.push(L[i + 1]); }
        drag = { type: 'clip', run: run.map(c => [c, c.start - cl.start]), clip: cl, track, grab: t - cl.start, start0: cl.start, track0: track, moved: false, x0: x };
        need = true; return;
      }
    }
    // ctrl-click header-less target toggle
    if (e.ctrlKey && track) {
      const i = P.targets.indexOf(track.id);
      if (i >= 0) P.targets.splice(i, 1); else P.targets.push(track.id);
      T.onSelect && T.onSelect(); need = true; return;
    }
    const st = snapT(Math.max(0, t));
    if (e.shiftKey && s.b - s.a > 0.001) {
      if (Math.abs(st - s.a) < Math.abs(st - s.b)) drag = { type: 'edge', which: 'a' }; else drag = { type: 'edge', which: 'b' };
      P.sel[drag.which] = st; T.onSelect && T.onSelect(); need = true; return;
    }
    drag = { type: 'sel', t0: st, x0: x, moved: false };
  });
  window.addEventListener('mousemove', e => {
    if (!drag || drag.type === 'scrub' || drag.type === 'ov') return;
    const { x, y } = pos(e, lanes);
    const t = Math.max(0, x2t(x));
    if (drag.type === 'sel') {
      if (Math.abs(x - drag.x0) > 3) drag.moved = true;
      if (drag.moved) {
        const st = snapT(t);
        P.sel = { a: Math.min(drag.t0, st), b: Math.max(drag.t0, st) };
        T.onSelect && T.onSelect();
      }
      autoScroll(x);
    } else if (drag.type === 'edge') {
      P.sel[drag.which] = snapT(t);
      if (P.sel.a > P.sel.b) { [P.sel.a, P.sel.b] = [P.sel.b, P.sel.a]; drag.which = drag.which === 'a' ? 'b' : 'a'; }
      T.onSelect && T.onSelect();
      autoScroll(x);
    } else if (drag.type === 'clip') {
      if (Math.abs(x - drag.x0) > 6) drag.moved = true;
      if (!drag.moved) return;
      let ns = Math.max(0, t - drag.grab);
      if (T.opts.snap && P.S.beat) ns = snapT(ns, 14);
      ns = Math.max(ns, -drag.run[0][1]); for (const [c, d] of drag.run) c.start = P.q(ns + d);
      const li = laneAt(y);
      if (li >= 0 && P.S.tracks[li] !== drag.track) {
        const set = drag.run.map(z => z[0]); drag.track.clips = drag.track.clips.filter(c => !set.includes(c));
        drag.track = P.S.tracks[li];
        drag.track.clips.push(...set);
      }
    } else if (drag.type === 'env') {
      drag.pt.t = Math.max(0, t);
      const li = P.S.tracks.indexOf(drag.track);
      const top = li * H + 5 + STRIP;
      drag.pt.g = Math.max(0, Math.min(1.5, (top + drag.hh - y) / drag.hh * 1.5));
      drag.track.env.sort((a, b) => a.t - b.t);
    }
    need = true;
  });
  window.addEventListener('mouseup', e => {
    if (!drag || drag.type === 'scrub' || drag.type === 'ov') return;
    const d = drag; drag = null;
    if (d.type === 'sel' && !d.moved) {
      P.sel = { a: 0, b: 0 };
      P.seek(snapT(d.t0));
      T.onSelect && T.onSelect();
    } else if (d.type === 'clip') {
      if (d.moved) { d.track.clips.sort((a, b) => a.start - b.start); T.onChange && T.onChange('Move clip'); }
      else { // click on strip: select clip range
        P.sel = { a: d.clip.start, b: d.clip.start + d.clip.dur }; T.onSelect && T.onSelect();
      }
    } else if (d.type === 'env') T.onChange && T.onChange('Volume line');
    need = true;
  });
  lanes.addEventListener('dblclick', e => {
    const { x, y } = pos(e, lanes);
    const li = laneAt(y); if (li < 0) return;
    const track = P.S.tracks[li], t = x2t(x);
    if (T.opts.env) {
      const top = li * H + 5 + STRIP, hh = H - 10 - STRIP;
      const gy = g => top + hh - (g / 1.5) * hh;
      const i = track.env.findIndex(p => Math.abs(t2x(p.t) - x) < 7 && Math.abs(gy(p.g) - y) < 8);
      if (i >= 0) { track.env.splice(i, 1); T.onChange && T.onChange('Volume line'); }
      return;
    }
    const cl = track.clips.find(c => t >= c.start && t <= c.start + c.dur);
    if (cl) { P.sel = { a: cl.start, b: cl.start + cl.dur }; T.onSelect && T.onSelect(); need = true; }
  });
  lanes.addEventListener('contextmenu', e => {
    e.preventDefault();
    const { x, y } = pos(e, lanes);
    T.onContext && T.onContext(e.clientX, e.clientY, x2t(x), laneAt(y));
  });
  lanes.addEventListener('mousemove', e => {
    if (drag) return;
    const { x, y } = pos(e, lanes);
    const li = laneAt(y);
    let cur = 'text';
    if (T.opts.env && li >= 0) cur = 'crosshair';
    else if (P.sel.b - P.sel.a > 0.001 && (Math.abs(x - t2x(P.sel.a)) < 6 || Math.abs(x - t2x(P.sel.b)) < 6)) cur = 'ew-resize';
    else if (li >= 0) {
      const tr = P.S.tracks[li], t = x2t(x), yIn = y - li * H - 5;
      if (yIn >= 0 && yIn <= STRIP && tr.clips.some(c => t >= c.start && t <= c.start + c.dur)) cur = 'grab';
    }
    lanes.style.cursor = cur;
  });
  const onWheel = e => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const { x } = pos(e, lanes);
      T.zoom(e.deltaY < 0 ? 1.18 : 1 / 1.18, x);
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || scroll.scrollHeight <= scroll.clientHeight + 2) {
      e.preventDefault();
      T.scrollBy((e.shiftKey ? e.deltaY : (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY)) / T.view.pps);
    }
  };
  lanes.addEventListener('wheel', onWheel, { passive: false });
  ruler.addEventListener('wheel', onWheel, { passive: false });
}
function autoScroll(x) {
  if (x > W - 20) T.scrollBy(12 / T.view.pps);
  else if (x < 20 && T.view.start > 0) T.scrollBy(-12 / T.view.pps);
}
function bindRuler() {
  ruler.addEventListener('mousemove', e => { const { x, y } = pos(e, ruler), h = y < MAP ? T.sectionAt(x) : null; ruler.style.cursor = h ? 'pointer' : 'text'; if (h !== hoverSec) { hoverSec = h; need = true; } });
  ruler.addEventListener('mouseleave', () => { if (hoverSec) { hoverSec = null; need = true; } });
  ruler.addEventListener('dblclick', e => { const { x, y } = pos(e, ruler), s = y < MAP && T.sectionAt(x); if (s) P.play(s.a); });
  ruler.addEventListener('contextmenu', e => { e.preventDefault(); const { x, y } = pos(e, ruler); T.onSectionMenu && T.onSectionMenu(e.clientX, e.clientY, y < MAP ? T.sectionAt(x) : null, x2t(x)); });
  ruler.addEventListener('mousedown', e => {
    const { x, y } = pos(e, ruler);
    if (y < MAP) { if (e.button) return; const s = T.sectionAt(x); if (s) { P.sel = { a: s.a, b: s.b }; if (!P.isPlaying()) P.playhead = s.a; T.onSelect && T.onSelect(); need = true; } return; }
    if (e.button) return;
    drag = { type: 'scrub' };
    P.seek(snapT(Math.max(0, x2t(x))));
    need = true;
  });
  window.addEventListener('mousemove', e => {
    if (!drag || drag.type !== 'scrub') return;
    const { x } = pos(e, ruler);
    P.playhead = Math.max(0, Math.min(P.end(), x2t(x)));
    if (!P.isPlaying()) P.emit('seek');
    need = true;
  });
  window.addEventListener('mouseup', () => {
    if (drag && drag.type === 'scrub') { drag = null; if (P.isPlaying()) P.seek(P.playhead); }
  });
}
function bindOverview() {
  const move = e => {
    const { x } = pos(e, ov);
    const end = Math.max(1, P.end());
    const vis = W / T.view.pps;
    T.view.start = Math.max(0, x / W * end - vis / 2);
    need = true;
  };
  ov.addEventListener('mousedown', e => { drag = { type: 'ov' }; move(e); });
  window.addEventListener('mousemove', e => { if (drag && drag.type === 'ov') move(e); });
  window.addEventListener('mouseup', () => { if (drag && drag.type === 'ov') drag = null; });
}
T.isDragging = () => !!drag;
window.Timeline = T;
})();
