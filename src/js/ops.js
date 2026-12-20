/* Wavly — editing operations shared by the UI and the AI assistant.
   Each op mutates Project state and returns a short human-readable result. Callers commit history. */
(function () {
'use strict';
const D = window.DSP, A = window.Analysis, P = window.Project, SR = D.SR;
const O = {};
const fmt = (t) => {
  if (!isFinite(t)) return '0:00';
  const neg = t < 0;
  const r = Math.round(Math.abs(t) * 10) / 10;
  const m = Math.floor(r / 60);
  const s = Math.round((r - m * 60) * 10) / 10;
  const ss = s % 1 ? s.toFixed(1) : String(s);
  return (neg ? '-' : '') + m + ':' + (s < 10 ? '0' : '') + ss;
};
O.fmt = fmt;
const range = (a, b) => `${fmt(a)}–${fmt(b)}`;
O.range = range;
O.settings = { lufs: -14, countStyle: 'voice', censor: 'mute' };

function need() { if (!P.hasAudio()) throw new Error('There is no audio yet — open a song first.'); }
function clampRange(a, b) { need(); const r = P.normRange(a, b); if (r[1] - r[0] < 0.01) throw new Error('That section is empty.'); return r; }
const isWhole = (a, b) => a < 0.01 && b > P.end() - 0.01;
const where = (a, b) => isWhole(a, b) ? 'the whole song' : range(a, b);

O.invalidateBeats = function () { P.S.beat = null; };

// ---------- Import / tracks ----------
O.importBuffer = function (buf, name, at = 0) {
  const id = P.addBuffer(buf);
  const t = P.addTrack(name);
  P.addClip(t, id, at, name);
  if (!P.S.name || P.S.name === 'Untitled') P.S.name = name.replace(/\.[^.]+$/, '');
  return `Added “${name}” (${fmt(buf.duration)})`;
};
O.flatten = async function (name) {
  need();
  const mix = await P.renderMix(0, P.end());
  P.S.tracks = [];
  const t = P.addTrack(name || P.S.name || 'Mix');
  P.addClip(t, P.addBuffer(mix), 0, t.name);
  P.targets = [];
  return t;
};
O.audibleTrackCount = () => P.S.tracks.filter(t => t.clips.length && !t.mute).length;

// ---------- Basic edits ----------
O.deleteRange = function (a, b) {
  [a, b] = clampRange(a, b);
  for (const t of P.targetTracks()) P.removeRange(t, a, b, true);
  P.shiftMarkers(b, -(b - a), a, b);
  O.invalidateBeats();
  return `Removed ${range(a, b)} (${fmt(b - a)})`;
};
O.crop = function (a, b) {
  [a, b] = clampRange(a, b);
  const end = P.end();
  for (const t of P.targetTracks()) { if (b < end) P.removeRange(t, b, end, true); if (a > 0) P.removeRange(t, 0, a, true); }
  P.S.markers = P.S.markers.filter(m => m.t >= a && m.t <= b).map(m => ({ ...m, t: m.t - a }));
  O.invalidateBeats();
  return `Kept only ${range(a, b)} — new length ${fmt(b - a)}`;
};
O.insertSilence = function (at, dur) {
  need();
  at = Math.max(0, Math.min(at, P.end()));
  for (const t of P.targetTracks()) P.insertGap(t, at, dur);
  P.shiftMarkers(at, dur);
  if (P.S.beat) O.invalidateBeats();
  return `Added ${dur.toFixed(dur % 1 ? 1 : 0)} s of silence at ${fmt(at)}`;
};
O.split = function (at) {
  need();
  for (const t of P.targetTracks()) P.splitAt(t, at);
  return `Split at ${fmt(at)}`;
};
O.repeat = function (a, b, times = 1) {
  [a, b] = clampRange(a, b);
  const len = b - a;
  for (const t of P.targetTracks()) {
    const src = t.clips.filter(c => c.start < b && P.clipEnd(c) > a).map(c => {
      const cs = Math.max(a, c.start), ce = Math.min(b, P.clipEnd(c));
      return { buf: c.buf, off: c.off + (cs - c.start), dur: ce - cs, rel: cs - a, name: c.name };
    });
    P.insertGap(t, b, len * times);
    for (let k = 0; k < times; k++) for (const c of src) t.clips.push({ id: P.nid('c'), buf: c.buf, off: c.off, dur: c.dur, start: b + k * len + c.rel, name: c.name });
    t.clips.sort((x, y) => x.start - y.start);
  }
  P.shiftMarkers(b, len * times);
  O.invalidateBeats();
  return `Repeated ${range(a, b)} ${times === 1 ? 'once' : times + ' times'} (+${fmt(len * times)})`;
};

// ---------- Processing ----------
O.tempo = async function (a, b, factor, vinyl = false) {
  [a, b] = clampRange(a, b);
  factor = Math.max(0.25, Math.min(4, factor));
  await P.applyTargets(a, b, buf => vinyl ? D.varispeed(buf, factor) : D.stretch(buf, factor));
  O.invalidateBeats();
  const pct = Math.round((factor - 1) * 1000) / 10;
  return `${pct < 0 ? 'Slowed' : 'Sped up'} ${where(a, b)} to ${Math.round(factor * 1000) / 10}% speed${vinyl ? ' (pitch changed too)' : ' (same key)'}`;
};
O.ramp = async function (a, b, from, to) {
  [a, b] = clampRange(a, b);
  await P.applyTargets(a, b, buf => D.stretch(buf, p => from + (to - from) * p));
  O.invalidateBeats();
  return `${to < from ? 'Gradually slowed' : 'Gradually sped up'} ${where(a, b)} from ${Math.round(from * 100)}% to ${Math.round(to * 100)}% speed`;
};
O.pitch = async function (a, b, semis) {
  [a, b] = clampRange(a, b);
  await P.applyTargets(a, b, buf => D.pitch(buf, semis));
  const n = Math.abs(semis);
  return `Moved the key ${semis > 0 ? 'up' : 'down'} ${n} semitone${n === 1 ? '' : 's'} for ${where(a, b)} (same speed)`;
};
O.gainDb = async function (a, b, db) {
  [a, b] = clampRange(a, b);
  const g = D.dbToGain(db);
  await P.applyTargets(a, b, buf => {
    let out = D.gain(buf, g);
    if (db > 0 && D.peak(out) > 0.99) out = D.limit(out, -0.5);
    return D.declick(out, 3);
  });
  return `${db >= 0 ? 'Raised' : 'Lowered'} the volume of ${where(a, b)} by ${Math.abs(Math.round(db * 10) / 10)} dB`;
};
O.fadeIn = async function (a, b, curve = 'smooth') {
  [a, b] = clampRange(a, b);
  await P.applyTargets(a, b, buf => D.fade(buf, buf.duration, 0, curve));
  return `Faded in over ${fmt(b - a)} (${range(a, b)})`;
};
O.fadeOut = async function (a, b, curve = 'smooth', endAfter = false) {
  [a, b] = clampRange(a, b);
  await P.applyTargets(a, b, buf => D.fade(buf, 0, buf.duration, curve));
  let msg = `Faded out over ${fmt(b - a)} (${range(a, b)})`;
  if (endAfter && P.end() - b > 0.05) { O.deleteRange(b, P.end()); msg += ' and ended the song there'; }
  return msg;
};
O.reverse = async function (a, b) {
  [a, b] = clampRange(a, b);
  await P.applyTargets(a, b, buf => D.declick(D.reverse(buf), 4));
  return `Reversed ${where(a, b)}`;
};
O.eqPreset = async function (a, b, name) {
  [a, b] = clampRange(a, b);
  const f = D.EQ_PRESETS[name]; if (!f) throw new Error('Unknown EQ preset');
  await P.applyTargets(a, b, buf => { let o = D.filter(buf, f); if (D.peak(o) > 0.99) o = D.limit(o, -1); return o; });
  return `Applied “${name}” EQ to ${where(a, b)}`;
};
O.eq5 = async function (a, b, gains) {
  [a, b] = clampRange(a, b);
  await P.applyTargets(a, b, buf => { let o = D.eq5(buf, gains); if (D.peak(o) > 0.99) o = D.limit(o, -1); return o; });
  return `Applied custom EQ to ${where(a, b)}`;
};
O.compress = async function (a, b, amt = 0.6) {
  [a, b] = clampRange(a, b);
  await P.applyTargets(a, b, buf => D.compress(buf, amt));
  return `Compressed ${where(a, b)} for a punchier, more even sound`;
};
O.reverb = async function (a, b, size = 'hall', mix = 0.3) {
  [a, b] = clampRange(a, b);
  await P.applyTargets(a, b, buf => D.reverb(buf, size, mix));
  return `Added ${size} reverb to ${where(a, b)}`;
};
O.echo = async function (a, b, delay = 0.35, fb = 0.4, mix = 0.35) {
  [a, b] = clampRange(a, b);
  if (P.S.beat && delay === 'beat') delay = P.S.beat.period;
  await P.applyTargets(a, b, buf => D.echo(buf, delay, fb, mix));
  return `Added echo to ${where(a, b)}`;
};
O.vocalReduce = async function (a, b, strength = 1) {
  [a, b] = clampRange(a, b);
  let mono = false;
  await P.applyTargets(a, b, buf => { if (D.isMonoish(buf)) { mono = true; return null; } return D.vocalReduce(buf, strength); });
  if (mono) throw new Error('This recording is mono, so vocals can’t be separated from the music with this method.');
  return `Reduced the vocals in ${where(a, b)} (karaoke-style). Results vary by song — undo if you don’t like it.`;
};
O.censor = async function (a, b, mode) {
  [a, b] = clampRange(a, b);
  mode = mode || O.settings.censor;
  await P.applyTargets(a, b, buf => {
    if (mode === 'bleep') return D.bleep(buf);
    if (mode === 'reverse') return D.declick(D.reverse(buf), 5);
    return D.make(buf.length);
  });
  return `${mode === 'bleep' ? 'Bleeped' : mode === 'reverse' ? 'Reversed' : 'Muted'} ${range(a, b)}`;
};
O.normalize = async function (mode = 'loudness', a, b) {
  need();
  if (a == null) { a = 0; b = P.end(); }
  [a, b] = clampRange(a, b);
  const target = O.settings.lufs;
  await P.applyTargets(a, b, buf => mode === 'peak' ? D.normalizePeak(buf, -1) : D.normalizeLoudness(buf, target));
  return mode === 'peak' ? `Normalized ${where(a, b)} to −1 dB peak` : `Set ${where(a, b)} to a standard loudness (${target} LUFS) so it matches your other tracks`;
};
O.trimSilence = async function () {
  need();
  const mix = await P.renderMix(0, P.end());
  const r = D.findAudible(mix, -50);
  if (!r) throw new Error('The song seems to be silent.');
  const end = P.end();
  const head = Math.max(0, r.start - 0.03), tail = Math.min(end, r.end + 0.15);
  const parts = [];
  if (end - tail > 0.2) { O.deleteRange(tail, end); parts.push(`${fmt(end - tail)} at the end`); }
  if (head > 0.15) { O.deleteRange(0, head); parts.push(`${fmt(head)} at the start`); }
  return parts.length ? `Trimmed silence: ${parts.join(' and ')}` : 'There was no extra silence to trim';
};

// ---------- Beats ----------
O.detectBeats = async function () {
  need();
  const end = P.end();
  const mix = await P.renderMix(0, Math.min(end, 600));
  const beat = await A.detectBeats(mix);
  P.S.beat = beat;
  if (!beat) return 'I couldn’t find a steady beat in this song.';
  return `Tempo: ${Math.round(beat.bpm)} BPM${beat.confidence < 0.3 ? ' (low confidence — the beat may be uneven)' : ''}`;
};
O.ensureBeats = async function () { if (!P.S.beat && P.hasAudio()) await O.detectBeats(); return P.S.beat; };
O.setCountOne = function (t) {
  const b = P.S.beat; if (!b) throw new Error('Detect the beat first.');
  const k = Math.round((t - b.first) / b.period);
  b.origin = ((k % 8) + 8) % 8;
  return `Count 1 now lines up with ${fmt(b.first + k * b.period)}`;
};
O.countsToSec = function (n) { const b = P.S.beat; return n * (b ? b.period : 0.5); };

// ---------- Count-in ----------
O.countIn = async function (style, beats = 4) {
  need();
  style = style || O.settings.countStyle;
  const beat = await O.ensureBeats();
  const p = beat ? beat.period : 0.5;
  const first = beat ? beat.first : 0;
  const G = beats * p;
  O.insertSilence(0, G);
  if (beat) { P.S.beat = { ...beat, first: first + G - Math.floor((first + G) / p) * p }; }
  const times = []; for (let k = 0; k < beats; k++) times.push(G + first - (beats - k) * p);
  const words = beats === 8 ? ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'] : ['five', 'six', 'seven', 'eight'].slice(4 - beats);
  let sounds = null, used = style;
  if (style === 'voice' && window.native && window.native.tts) {
    try {
      const wavs = await window.native.tts(words);
      if (wavs) {
        sounds = [];
        for (const w of wavs) {
          let b = await P.decode(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength));
          const r = D.findAudible(b, -40);
          if (r) b = D.slice(b, Math.max(0, r.start - 0.01), r.end);
          if (b.duration > p * 0.95) b = D.fade(D.slice(b, 0, p * 0.95), 0, 0.03);
          sounds.push(D.normalizePeak(b, -2));
        }
      }
    } catch (e) { sounds = null; }
  }
  if (!sounds) {
    used = style === 'voice' ? 'click' : style;
    const key = used === 'clap' ? 'clap' : 'click';
    const s = await D.makeSfx(key);
    sounds = words.map((_, i) => i === 0 ? s : D.gain(s, 0.75));
  }
  let t = P.S.tracks.find(x => x.kind === 'count');
  if (!t) { t = P.addTrack('Count-in', { kind: 'count' }); t.color = '#ffd166'; P.S.tracks.splice(P.S.tracks.indexOf(t), 1); P.S.tracks.unshift(t); }
  times.forEach((tt, i) => P.addClip(t, P.addBuffer(sounds[i]), Math.max(0, tt), words[i]));
  const lbl = beats === 8 ? '“1…8”' : '“5, 6, 7, 8”';
  return `Added a ${lbl} count-in (${used === 'voice' ? 'spoken' : used === 'clap' ? 'claps' : 'clicks'}) at ${Math.round(60 / p)} BPM before the music${used !== style ? ' — spoken voice isn’t available here, so I used clicks' : ''}`;
};

// ---------- Sound effects ----------
O.sfx = async function (key, at, alignEnd = false) {
  need();
  const s = await D.makeSfx(key);
  let t = P.S.tracks.find(x => x.kind === 'sfx');
  if (!t) { t = P.addTrack('Sound FX', { kind: 'sfx' }); t.color = '#ff6b9a'; }
  // risers/swells should END on the moment; hits START on it
  const endAligned = alignEnd || ['riser', 'swell'].includes(key);
  const start = Math.max(0, endAligned ? at - s.duration : at);
  P.addClip(t, P.addBuffer(s), start, D.SFX[key].label);
  return `Added ${D.SFX[key].label.toLowerCase()} at ${fmt(endAligned ? at : start)}`;
};

// ---------- Length (smart cut / extend) ----------
O.lastCuts = [];
O.fitLength = async function (target, opts = {}) {
  need();
  const end = P.end();
  if (target < 3) throw new Error('That length is too short.');
  if (Math.abs(end - target) < 0.08) return `It’s already ${fmt(end)} long`;
  const multi = O.audibleTrackCount() > 1;
  const mix = await P.renderMix(0, end);
  await D.tick();
  let beat = P.S.beat || await A.detectBeats(mix);
  let plan;
  if (opts.hard) {
    if (target > end) throw new Error(`The song is only ${fmt(end)} long.`);
    plan = { segments: [[0, target]], fadeOut: opts.fade ? Math.min(5, target * 0.05) : 0.02, method: 'hard', length: target, cuts: [] };
  } else {
    plan = await A.planLength(mix, beat, target);
  }
  if (plan.method === 'cannot-extend') throw new Error(`I couldn’t find a clean section to repeat to reach ${fmt(target)}. Try “repeat 1:00 to 1:30” instead.`);
  let out = D.joinXfade(plan.segments.map(([a, b]) => D.slice(mix, a, b)), 0.03);
  if (plan.fadeOut) out = D.fade(out, 0, plan.fadeOut, 'smooth');
  else if (opts.fade && plan.method !== 'fade') out = D.fade(out, 0, Math.min(4, out.duration * 0.04), 'smooth');
  let nudge = 0;
  const preLen = out.duration;
  const exact = opts.exact !== false;
  if (exact && out.duration < target - 0.06 && (target / out.duration - 1) <= 0.03) {
    const f = out.duration / target; out = await D.stretch(out, f); nudge = (1 - f) * 100;
  } else if (exact && out.duration > target + 0.02 && (out.duration / target - 1) <= 0.03 && plan.method !== 'hard') {
    const f = out.duration / target; out = await D.stretch(out, f); nudge = (1 - f) * 100;
  }
  if (out.duration > target + 0.001 && target < end) out = D.fade(D.slice(out, 0, target), 0, 0.02, 'linear');
  // replace content
  const name = P.S.name || 'Song';
  P.S.tracks = [];
  const t = P.addTrack(name);
  P.addClip(t, P.addBuffer(out), 0, name);
  P.targets = [];
  P.S.markers = [];
  P.S.loop.on = false;
  O.invalidateBeats();
  O.lastCuts = (plan.cuts || []).map(c => c * (out.duration / preLen));
  // describe
  const removed = [];
  for (let k = 0; k + 1 < plan.segments.length; k++) removed.push([plan.segments[k][1], plan.segments[k + 1][0]]);
  let msg = `${target < end ? 'Cut' : 'Extended'} from ${fmt(end)} to ${fmt(out.duration)}`;
  if (multi) msg += ' (combined all tracks into one)';
  if (plan.method === 'phrase-cut') msg += `. Removed ${removed.length === 1 ? 'one section' : removed.length + ' sections'} on the beat (${removed.map(([a, b]) => range(a, b)).join(', ')}), joined on matching 8-counts, and kept the song’s real ending`;
  else if (plan.method === 'phrase-repeat') msg += `. Repeated ${removed.map(([a, b]) => range(b, a)).join(', ')} on the beat`;
  else if (plan.method === 'fade') msg += `. No clean cut kept the real ending, so I faded it out over the last ${fmt(plan.fadeOut)}`;
  else if (plan.method === 'hard') msg += opts.fade ? ' with a quick fade at the end' : ' (straight cut)';
  if (nudge) msg += `. Nudged the tempo ${Math.abs(nudge).toFixed(1)}% ${nudge > 0 ? 'slower' : 'faster'} (not noticeable) so it lands exactly on ${fmt(target)}`;
  else if (out.duration < target - 0.2) msg += `. That’s ${fmt(target - out.duration)} under your limit`;
  return msg;
};

// Make it sound good: tidy edges, smooth ending, even loudness
O.polish = async function (opts = {}) {
  need();
  const notes = [];
  const withAudio = P.S.tracks.filter(t => t.clips.length);
  if (withAudio.length > 1) notes.push('combined tracks');
  await O.flatten(P.S.name);
  const end = P.end();
  const mix = await P.renderMix(0, end);
  const r = D.findAudible(mix, -50);
  if (r && !opts.keepLength) {
    if (r.end < end - 0.6) { O.deleteRange(r.end + 0.2, end); notes.push('trimmed silence at the end'); }
    if (r.start > 0.35) { O.deleteRange(0, r.start - 0.02); notes.push('trimmed silence at the start'); }
  }
  let out = await P.renderMix(0, P.end());
  const tailDb = D.rmsDb(out, out.duration - 0.3, out.duration), bodyDb = D.rmsDb(out);
  if (tailDb > bodyDb - 6 && !opts.noFade) { out = D.fade(out, 0, Math.min(3, out.duration * 0.03), 'smooth'); notes.push('smoothed the abrupt ending'); }
  out = D.fade(out, 0.008, 0, 'linear');
  const before = D.lufs(out);
  out = D.normalizeLoudness(out, O.settings.lufs);
  notes.push(`evened the loudness (${before.toFixed(1)} → ${O.settings.lufs} LUFS)`);
  const t = P.S.tracks[0];
  t.clips = []; t.env = [];
  P.addClip(t, P.addBuffer(out), 0, t.name);
  return `Polished: ${notes.join(', ')}`;
};

// ---------- Mix builder ----------
O.mixTracks = async function (order, xf = 3, beatmatch = false) {
  need();
  const tracks = (order || P.S.tracks.filter(t => t.clips.length && t.kind === 'audio').map(t => t.id)).map(id => P.track(id)).filter(Boolean);
  if (tracks.length < 2) throw new Error('Add at least two songs to build a mix.');
  const songs = [];
  for (const t of tracks) {
    const b = P.renderTrackRange(t, 0, P.trackEnd(t));
    const r = D.findAudible(b, -50);
    songs.push({ name: t.name, buf: r ? D.slice(b, r.start, r.end) : b });
  }
  let targetBpm = null;
  if (beatmatch) {
    for (const s of songs) { s.beat = await A.detectBeats(s.buf); await D.tick(); }
    targetBpm = songs[0].beat ? songs[0].beat.bpm : null;
    if (targetBpm) for (let i = 1; i < songs.length; i++) {
      const b = songs[i].beat; if (!b) continue;
      let f = targetBpm / b.bpm;
      if (f > 1.5) f /= 2; else if (f < 0.67) f *= 2;
      if (Math.abs(f - 1) > 0.005 && Math.abs(f - 1) < 0.25) songs[i].buf = await D.stretch(songs[i].buf, f);
    }
  }
  const xs = Math.round(xf * SR);
  let total = songs[0].buf.length;
  for (let i = 1; i < songs.length; i++) total += songs[i].buf.length - Math.min(xs, songs[i].buf.length, songs[i - 1].buf.length);
  const L = new Float32Array(total), R = new Float32Array(total);
  let pos = 0; const starts = [];
  songs.forEach((s, i) => {
    const [l, r] = D.chans(s.buf);
    const ov = i ? Math.min(xs, l.length, songs[i - 1].buf.length) : 0;
    const st = pos - ov; starts.push(st / SR);
    for (let k = 0; k < l.length; k++) {
      let gIn = 1;
      if (k < ov) gIn = Math.sin((k / ov) * Math.PI / 2);
      if (i && k < ov) { const go = Math.cos((k / ov) * Math.PI / 2); L[st + k] *= go; R[st + k] *= go; }
      L[st + k] += l[k] * gIn; R[st + k] += r[k] * gIn;
    }
    pos = st + l.length;
  });
  const out = D.limit(D.fromArrays(L, R), -1);
  for (const t of tracks) t.mute = true;
  const mt = P.addTrack('Mix');
  P.addClip(mt, P.addBuffer(out), 0, 'Mix');
  P.S.markers.push(...songs.map((s, i) => ({ id: P.nid('m'), t: starts[i], name: s.name.replace(/\.[^.]+$/, '') })));
  O.invalidateBeats();
  return `Built a ${fmt(out.duration)} mix of ${songs.length} songs with ${xf}s crossfades${targetBpm ? `, all matched to ${Math.round(targetBpm)} BPM` : ''}. The original tracks are muted (not deleted).`;
};

// ---------- Markers & loop ----------
O.addMarker = function (t, name) {
  P.S.markers.push({ id: P.nid('m'), t, name: name || `Marker ${P.S.markers.length + 1}` });
  P.S.markers.sort((a, b) => a.t - b.t);
  return `Added marker “${name || 'Marker'}” at ${fmt(t)}`;
};
O.setLoop = function (a, b) {
  [a, b] = clampRange(a, b);
  P.S.loop = { on: true, a, b };
  return `Looping ${range(a, b)} for practice (playback only — the song isn’t changed)`;
};

// ---------- Recording ----------
O.addRecording = function (buf, at) {
  let t = P.S.tracks.find(x => x.kind === 'voice');
  if (!t) { t = P.addTrack('Voice-over', { kind: 'voice' }); t.color = '#a58bff'; }
  P.addClip(t, P.addBuffer(buf), at, 'Recording');
  return `Recorded ${fmt(buf.duration)} of voice at ${fmt(at)}`;
};

window.Ops = O;
})();
