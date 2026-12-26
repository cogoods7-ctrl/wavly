/* Wavly — editing operations shared by the buttons and the assistant.
   Each one changes the project and returns a short plain-English result. The caller records it in History. */
(function () {
'use strict';
const D = window.DSP, A = window.Analysis, P = window.Project, J = window.Jobs, SR = D.SR;
const O = {};
const fmt = (t) => {
  if (!isFinite(t)) return '0:00';
  const neg = t < 0, r = Math.round(Math.abs(t) * 10) / 10, m = Math.floor(r / 60), s = Math.round((r - m * 60) * 10) / 10;
  return (neg ? '-' : '') + m + ':' + (s < 10 ? '0' : '') + (s % 1 ? s.toFixed(1) : s);
};
O.fmt = fmt;
const range = (a, b) => `${fmt(a)}–${fmt(b)}`;
const secs = x => { x = Math.round(x * 10) / 10; return x >= 60 ? fmt(x) : `${x} second${x === 1 ? '' : 's'}`; };
O.range = range; O.secs = secs;
O.settings = { lufs: -14, countStyle: 'voice', censor: 'mute' };
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
O.list = list;

function need() { if (!P.hasAudio()) throw new Error('Open a song first, then try again.'); }
function clampRange(a, b) { need(); const r = P.normRange(a, b); if (r[1] - r[0] < 0.01) throw new Error('That part is empty. Check the times: the song is ' + fmt(P.end()) + ' long.'); return r; }
const isWhole = (a, b) => a < 0.01 && b > P.end() - 0.01;
// name the section when the range matches one, so replies read naturally
function where(a, b) {
  if (isWhole(a, b)) return 'the whole song';
  const s = (P.S.sections || []).find(s => Math.abs(s.a - a) < 0.3 && Math.abs(s.b - b) < 0.3);
  return s ? `${O.secName(s)} (${range(a, b)})` : range(a, b);
}
O.where = where;

// ---------- Listening: beats, counts and sections ----------
O.TYPES = { intro: 'Intro', verse: 'Verse', chorus: 'Chorus', bridge: 'Bridge', ending: 'Ending' };
O.secName = function (s, the = true) {
  if (s.name) return s.name;
  const all = P.S.sections.filter(x => x.type === s.type && !x.name), base = O.TYPES[s.type] || 'Part';
  return all.length > 1 ? `${base} ${all.indexOf(s) + 1}` : the ? 'the ' + base.toLowerCase() : base;
};
let listening = null;
O.listen = function (force) { // finds counts and sections for every song in the project
  if (P.S.beat && !force) return Promise.resolve(P.S.beat);
  if (listening) return listening;
  const S = P.S;
  listening = (async () => {
    let t = [], c = [], secs = [], main = null, edge = 0;
    const tracks = S.tracks.filter(x => x.kind === 'audio' && x.clips.length && !x.mute).sort((x, y) => x.clips[0].start - y.clips[0].start);
    for (const tr of tracks) {
      const a = tr.clips[0].start, b = Math.min(P.trackEnd(tr), a + 900);
      if (b - edge < 4) continue;
      const r = await J.listen('analyze', P.renderTrackRange(tr, a, b));
      if (!r.beat) continue;
      if (!main) main = r.beat;
      r.beat.t.forEach((x, i) => { if (x + a >= edge - 0.01) { t.push(x + a); c.push(r.beat.c[i]); } });
      r.sections.forEach(s => { if (s.a + a >= edge - 0.5) secs.push({ type: s.type, a: s.a + a, b: s.b + a }); });
      edge = b;
    }
    if (P.S !== S) return P.S.beat; // the project changed while listening
    S.beat = main ? { ...main, t, c } : null;
    if (!S.sections.some(s => s.user)) S.sections = secs;
    return S.beat;
  })().finally(() => { listening = null; });
  return listening;
};
O.ensureBeats = () => P.hasAudio() ? O.listen() : Promise.resolve(null);
O.invalidateBeats = function () { P.S.beat = null; if (!P.S.sections.some(s => s.user)) P.S.sections = []; };
O.period = () => P.S.beat ? P.S.beat.period : 0.5;
O.detectBeats = async function () {
  need(); await O.listen(true); const b = P.S.beat;
  if (!b) return 'I couldn’t find a steady beat in this song.';
  return `${Math.round(b.bpm)} BPM${b.cycle === 6 ? ', counted in 6s like a waltz' : ''}${b.steady ? '' : '. The tempo drifts a little, so the counts follow it'}`;
};
O.setCountOne = function (t) {
  const b = P.S.beat; if (!b) throw new Error('I haven’t found the beat yet. Press the BPM button first.');
  const k = A.nearestBeat(b, t), cy = b.cycle || 8;
  P.S.beat = { ...b, c: b.t.map((_, i) => (((i - k) % cy) + cy) % cy + 1) };
  return `Count 1 now lands at ${fmt(b.t[k])}`;
};
O.scaleCounts = function (dbl) { // counts running half or twice as fast as the dancers count
  const b = P.S.beat; if (!b) throw new Error('I haven’t found the beat yet.');
  const cy = b.cycle || 8; let t = [], one;
  if (dbl) { b.t.forEach((x, i) => { t.push(x); if (i + 1 < b.t.length) t.push((x + b.t[i + 1]) / 2); }); one = b.c.indexOf(1) * 2; }
  else { const k = Math.max(0, b.c.indexOf(1)); t = b.t.filter((_, i) => (i - k) % 2 === 0); one = Math.floor(k / 2); }
  P.S.beat = { ...b, t, c: t.map((_, i) => (((i - one) % cy) + cy) % cy + 1), period: b.period * (dbl ? 0.5 : 2), bpm: Math.round(b.bpm * (dbl ? 200 : 50)) / 100 };
  return `Counting ${dbl ? 'twice as fast' : 'half as fast'} now (${Math.round(P.S.beat.bpm)} BPM)`;
};
O.setCycle = function (cy) { const b = P.S.beat; if (!b) throw new Error('I haven’t found the beat yet.'); const k = Math.max(0, b.c.indexOf(1)); P.S.beat = { ...b, cycle: cy, c: b.t.map((_, i) => (((i - k) % cy) + cy) % cy + 1) }; return `Counting in ${cy}s now`; };
O.setSection = function (type, a, b) {
  need(); [a, b] = clampRange(a, b); const out = [];
  for (const s of P.S.sections) {
    if (s.b <= a + 0.05 || s.a >= b - 0.05) { out.push(s); continue; }
    if (s.a < a - 1) out.push({ ...s, b: a }); if (s.b > b + 1) out.push({ ...s, a: b });
  }
  const known = O.TYPES[type]; out.push({ type: known ? type : 'part', ...(known ? {} : { name: type }), a, b, user: true });
  P.S.sections = out.sort((x, y) => x.a - y.a);
  return `Got it: ${range(a, b)} is ${known ? 'the ' + type : '“' + type + '”'}`;
};
O.listSections = function () {
  if (!P.S.sections.length) return 'I couldn’t pick out clear sections in this song. You can teach me: select a part and say “this is the chorus”.';
  return 'Here’s how I hear it: ' + P.S.sections.map(s => `${O.secName(s, false)} ${range(s.a, s.b)}`).join(' · ');
};

// ---------- Import ----------
O.importBuffer = function (buf, name, at) {
  const songs = P.S.tracks.filter(t => t.kind === 'audio' && t.clips.length);
  if (at == null) at = songs.length ? Math.max(...songs.map(P.trackEnd)) : 0; // new songs line up after the last one
  const t = P.addTrack(name); P.addClip(t, P.addBuffer(buf), at, name);
  if (!P.S.name || P.S.name === 'Untitled') P.S.name = name.replace(/\.[^.]+$/, '');
  P.S.beat = null;
  return `Added “${name}” (${fmt(buf.duration)})`;
};
O.songMix = () => P.renderMix(0, P.end(), P.songTracks());

// ---------- Cutting ----------
O.deleteRange = function (a, b) {
  [a, b] = clampRange(a, b); const end = P.end(), w = where(a, b);
  if (a < 0.05 && b > end - 0.05) throw new Error('That would remove the whole song.');
  P.arrange([[0, a], [b, end]]);
  O.lastCuts = a > 0.05 && b < end - 0.05 ? [a] : [];
  return `Removed ${w}. The song is now ${fmt(P.end())}`;
};
// Remove a part so the two sides meet on the beat
O.smartDelete = async function (a, b) {
  [a, b] = clampRange(a, b); const end = P.end();
  if (a < 0.05 || b > end - 0.05 || b - a < 1.2) return O.deleteRange(a, b);
  await O.ensureBeats(); const bt = P.S.beat, w = where(a, b);
  if (bt) {
    const i = A.nearestBeat(bt, a), per = bt.period;
    const sa = Math.abs(bt.t[i] - a) < per * 0.75 ? bt.t[i] : a, ci = bt.c[i];
    let best = b, bd = per * 2.6; // land on the same count so the 8s stay unbroken
    bt.t.forEach((x, k) => { if (sa !== bt.t[i]) return; if (bt.c[k] === ci && Math.abs(x - b) < bd) { bd = Math.abs(x - b); best = x; } });
    if (best === b) { const k = A.nearestBeat(bt, b); if (Math.abs(bt.t[k] - b) < per * 0.6) best = bt.t[k]; }
    if (best - sa > 0.5) { a = sa; b = best; }
  }
  let segs = [[0, a], [b, end]];
  try { segs = await J.listen('alignJoins', await O.songMix(), segs); } catch (e) { /* plain join is fine */ }
  P.arrange(segs); O.lastCuts = [a];
  return `Removed ${w} and joined it on the beat. The song is now ${fmt(P.end())}`;
};
O.crop = function (a, b) {
  [a, b] = clampRange(a, b); const w = where(a, b); P.arrange([[a, b]]);
  return `Kept only ${w}. New length ${fmt(P.end())}`;
};
O.insertSilence = function (at, dur) {
  need(); at = P.q(Math.max(0, Math.min(at, P.end()))); dur = P.q(dur);
  const tr = P.targets.length ? P.targetTracks() : P.S.tracks;
  for (const t of tr) P.insertGap(t, at, dur);
  P.remap([{ a: 0, b: at, to: 0, k: 1 }, { a: at, b: 1e6, to: at + dur, k: 1 }].filter(s => s.b > s.a));
  return `Added ${secs(dur)} of silence ${at < 0.02 ? 'at the start' : at > P.end() - dur - 0.02 ? 'at the end' : 'at ' + fmt(at)}`;
};
O.split = function (at) { need(); for (const t of P.targetTracks()) P.splitAt(t, P.q(at)); return `Split at ${fmt(at)}`; };
O.repeat = async function (a, b, times = 1) {
  [a, b] = clampRange(a, b); await O.ensureBeats(); const bt = P.S.beat, w = where(a, b), end = P.end();
  if (bt && b - a > bt.period * 3) { // whole counts loop cleanly
    const i = A.nearestBeat(bt, a), j = A.nearestBeat(bt, b);
    if (Math.abs(bt.t[i] - a) < bt.period * 0.6) a = bt.t[i]; if (Math.abs(bt.t[j] - b) < bt.period * 0.6 && b < end - 0.3) b = bt.t[j];
  }
  let segs = [[0, b]]; for (let k = 0; k < times; k++) segs.push([a, k < times - 1 ? b : end]);
  try { segs = await J.listen('alignJoins', await O.songMix(), segs); } catch (e) { /* ok */ }
  P.arrange(segs); O.lastCuts = []; for (let k = 0; k < times; k++) O.lastCuts.push(b + k * (b - a));
  return `Repeated ${w} ${times === 1 ? 'once more' : times + ' more times'}. The song is now ${fmt(P.end())}`;
};
O.trimSilence = async function (which = 'both') {
  need(); const mix = await P.renderMix(), r = D.findAudible(mix, -50), end = P.end();
  if (!r) throw new Error('The song seems to be silent.');
  const head = which !== 'end' && r.start > 0.15 ? r.start - 0.03 : 0, tail = which !== 'start' && end - r.end > 0.35 ? r.end + 0.15 : end;
  if (!head && tail === end) return { msg: `There’s no silence to trim at the ${which === 'both' ? 'start or end' : which}.`, nochange: true };
  P.arrange([[head, tail]]);
  return `Trimmed ${list([head ? secs(head) + ' of silence at the start' : '', end - tail > 0.05 ? secs(end - tail) + ' at the end' : ''].filter(Boolean))}`;
};

// ---------- Endings ----------
O.endAt = async function (t, style = 'fade') {
  need(); const end = P.end(); if (t > end + 0.05) throw new Error(`The song is only ${fmt(end)} long.`);
  if (style === 'ring') {
    await O.ensureBeats(); const bt = P.S.beat; let e = t;
    if (bt) { let bd = 9; bt.t.forEach((x, k) => { const d = Math.abs(x - t) + (bt.c[k] === 1 ? 0 : bt.c[k] === 5 ? bt.period * 2 : 99); if (d < bd) { bd = d; e = x; } }); e = Math.min(end, e + Math.min(0.2, bt.period * 0.45)); }
    if (e < end) P.arrange([[0, e]]);
    const a = Math.max(0, e - 4), src = P.end(), tail = 2.2;
    for (const tr of P.songTracks()) if (P.trackHasAudioIn(tr, a, src)) await P.applyToRange(tr, a, src, buf => D.ringOut(buf, tail), { newDur: src - a + tail });
    return `Ended on the beat at ${fmt(e)} and let the last hit ring out (${fmt(P.end())} total)`;
  }
  if (t < end - 0.02) P.arrange([[0, t]]);
  if (style === 'hard') return `The song now stops at ${fmt(t)}`;
  const d = Math.min(style === 'long' ? 6 : 3, t / 4);
  await P.applyTargets(P.end() - d, P.end(), b => D.fade(b, 0, d, 'smooth'));
  return `The song now ends at ${fmt(t)} with a ${secs2(d)} fade`;
};
O.smoothEnding = async function () {
  need(); await O.ensureBeats(); const mix = await O.songMix(), end = P.end(), r = D.findAudible(mix, -45), e = r ? Math.min(end, r.end + 0.05) : end;
  return O.endAt(e, 'ring');
};

// ---------- Sound ----------
const proc = (a, b, fn, ...args) => P.applyTargets(a, b, buf => J.dsp(fn, buf, ...args), { trim: true });
O.tempo = async function (a, b, factor, vinyl = false) {
  [a, b] = clampRange(a, b); factor = Math.max(0.4, Math.min(2.5, factor)); const w = where(a, b), was = P.end(), bpm = P.S.beat && P.S.beat.bpm, whole = isWhole(a, b);
  if (Math.abs(factor - 1) < 0.002) return { msg: 'It’s already at that speed.', nochange: true };
  const core = (b - a) / factor;
  await P.applyTargets(a, b, buf => vinyl ? D.varispeed(buf, factor) : D.stretch(buf, factor), { newDur: core, trim: true });
  const pct = Math.round(Math.abs(factor - 1) * 1000) / 10;
  return `${factor < 1 ? 'Slowed' : 'Sped up'} ${w} by ${pct}%${vinyl ? ' (the key moved too, like a record)' : ', same key'}${bpm && whole ? `. ${Math.round(bpm)} → ${Math.round(bpm * factor)} BPM` : ''}. Length ${fmt(was)} → ${fmt(P.end())}`;
};
O.ramp = async function (a, b, from, to) {
  [a, b] = clampRange(a, b); const w = where(a, b); let d = 0; for (let i = 0; i < 400; i++) d += (b - a) / 400 / (from + (to - from) * (i + 0.5) / 400);
  await P.applyTargets(a, b, buf => D.stretch(buf, p => from + (to - from) * p), { newDur: d });
  return `${to < from ? 'Gradually slows down' : 'Gradually speeds up'} over ${w}, reaching ${Math.round(to * 100)}% speed`;
};
O.pitch = async function (a, b, semis) {
  [a, b] = clampRange(a, b); const w = where(a, b); await P.applyTargets(a, b, buf => D.pitch(buf, semis), { trim: true }); const n = Math.abs(semis);
  return `Moved the key ${semis > 0 ? 'up' : 'down'} ${n} semitone${n === 1 ? '' : 's'} for ${w}, same speed`;
};
O.gainDb = async function (a, b, db) {
  [a, b] = clampRange(a, b); await P.applyTargets(a, b, buf => J.dsp('gainLimit', buf, D.dbToGain(db)), { trim: true, xf: isWhole(a, b) ? 0 : 0.12 });
  const n = Math.abs(db); return `Made ${where(a, b)} ${db >= 0 ? 'louder' : 'quieter'} (${db >= 0 ? '+' : '−'}${Math.round(n * 10) / 10} dB, ${n < 2.2 ? 'a touch' : n < 4.5 ? 'clearly noticeable' : n < 8 ? 'a big change' : 'a huge change'})`;
};
O.fadeIn = async function (a, b, curve = 'smooth') {
  [a, b] = clampRange(a, b); let pre = 0;
  if (a > 0.05) { P.arrange([[a, P.end()]]); pre = a; b -= a; a = 0; }
  await P.applyTargets(a, b, buf => D.fade(buf, b - a, 0, curve), { xf: 0 });
  return `Fades in over the first ${secs(b - a)}${pre ? ` (now starts at what was ${fmt(pre)})` : ''}`;
};
O.fadeOut = async function (a, b, curve = 'smooth') {
  [a, b] = clampRange(a, b); const cut = P.end() - b > 0.05; if (cut) P.arrange([[0, b]]);
  await P.applyTargets(a, b, buf => D.fade(buf, 0, b - a, curve), { xf: 0 });
  return `Fades out over ${cut ? range(a, b) + ', and the song ends there' : 'the last ' + secs(b - a)}`;
};
O.swell = async function (a, b, g0, g1) { [a, b] = clampRange(a, b); const w = where(a, b); await P.applyTargets(a, b, buf => D.ramp(buf, g0, g1), { xf: 0.02 }); return `${g1 > g0 ? 'Gets gradually louder' : 'Gets gradually quieter'} over ${w}`; };
O.reverse = async function (a, b) { [a, b] = clampRange(a, b); await P.applyTargets(a, b, buf => D.reverse(buf), { xf: 0.005 }); return `Reversed ${where(a, b)}`; };
O.eqPreset = async function (a, b, name) {
  [a, b] = clampRange(a, b); const f = D.EQ_PRESETS[name]; if (!f) throw new Error('I don’t have that sound setting.');
  await proc(a, b, 'eqLimit', f); return `Applied “${name}” to ${where(a, b)}`;
};
O.eq5 = async function (a, b, gains) { [a, b] = clampRange(a, b); await proc(a, b, 'eq5', gains); return `Applied your equalizer to ${where(a, b)}`; };
O.compress = async function (a, b, amt = 0.6) { [a, b] = clampRange(a, b); await P.applyTargets(a, b, buf => D.compress(buf, amt), { trim: true }); return `Made ${where(a, b)} punchier and more even`; };
O.reverb = async function (a, b, size = 'hall', mix = 0.3) { [a, b] = clampRange(a, b); await P.applyTargets(a, b, buf => D.reverb(buf, size, mix)); return `Added ${size} reverb to ${where(a, b)}`; };
O.echo = async function (a, b, delay = 0.35, fb = 0.4, mix = 0.35) { [a, b] = clampRange(a, b); await proc(a, b, 'echo', delay, fb, mix); return `Added echo to ${where(a, b)}`; };
O.level = async function (a, b) { [a, b] = clampRange(a, b); await proc(a, b, 'level', 0.7); return `Evened out ${where(a, b)}: quiet parts are up, loud parts are down`; };
O.vocalReduce = async function (a, b, strength = 1) {
  [a, b] = clampRange(a, b); let mono = 0, n = 0;
  await P.applyTargets(a, b, buf => { n++; if (D.isMonoish(buf)) { mono++; return null; } return J.dsp('vocalReduce', buf, strength); });
  if (mono && mono === n) throw new Error('This recording is mono (the same sound in both speakers), so I can’t separate the singer. A stereo copy of the song would work.');
  return `${strength < 1 ? 'Turned the vocals down' : 'Took out as much of the vocals as I could'} in ${where(a, b)}. How clean it sounds depends on how the song was recorded`;
};
O.censor = async function (a, b, mode) {
  [a, b] = clampRange(a, b); mode = mode || O.settings.censor;
  await P.applyTargets(a, b, buf => mode === 'bleep' ? D.bleep(buf) : mode === 'reverse' ? D.reverse(buf) : D.make(buf.length), { xf: 0.006 });
  return `${mode === 'bleep' ? 'Bleeped' : mode === 'reverse' ? 'Reversed' : 'Muted'} ${range(a, b)} (${secs(b - a)})`;
};
O.normalize = async function (mode = 'loudness', a, b) {
  need(); if (a == null) { a = 0; b = P.end(); } [a, b] = clampRange(a, b);
  await proc(a, b, mode === 'peak' ? 'normalizePeak' : 'normalizeLoudness', mode === 'peak' ? -1 : O.settings.lufs);
  return mode === 'peak' ? `Raised ${where(a, b)} to full volume without distortion` : `Set ${where(a, b)} to the standard show volume, so it matches your other songs`;
};

// ---------- Fit to length ----------
O.lastCuts = []; O.fit = null;
O.fitLength = async function (target, opts = {}) {
  need(); const end = P.end();
  if (target < 3) throw new Error('That length is too short.');
  if (Math.abs(end - target) < 0.08) return { msg: `It’s already ${fmt(end)} long.`, nochange: true };
  if (opts.style === 'hard' || opts.style === 'fade' || opts.style === 'ring') {
    if (target > end) throw new Error(`The song is only ${fmt(end)} long.`);
    return O.endAt(target, opts.style === 'fade' ? 'long' : opts.style);
  }
  await O.ensureBeats();
  const mix = await O.songMix(), plans = await J.listen('planLength', mix, P.S.beat, target, { sections: P.S.sections, keep: opts.keep || [], noFade: opts.noFade });
  if (!plans.length) throw new Error(target > end ? `I couldn’t find a part that repeats cleanly to reach ${fmt(target)}. Try “repeat the chorus” instead.` : `I couldn’t find a clean way to get to ${fmt(target)} while keeping all of that. Try letting me cut from somewhere else.`);
  O.fit = { target, end, plans, at: 0, before: P.history.stack[P.history.idx], opts, after: null };
  return applyPlan(mix);
};
async function applyPlan(mix) {
  const F = O.fit, plan = F.plans[F.at], { target, end } = F;
  const names = []; let segs = plan.segs;
  for (let k = 1; k < segs.length; k++) names.push(target < end ? where(segs[k - 1][1], segs[k][0]) : where(segs[k][0], segs[k - 1][1]));
  if (segs.length > 1) { try { segs = await J.listen('alignJoins', mix, segs); } catch (e) { /* ok */ } }
  P.arrange(segs);
  let joins = []; { let p = 0; for (let k = 0; k < segs.length - 1; k++) { p += segs[k][1] - segs[k][0]; joins.push(p); } }
  let len = P.end(), nudge = 0;
  if (plan.fade) await P.applyTargets(len - plan.fade, len, b => D.fade(b, 0, plan.fade, 'smooth'), { xf: 0 });
  else if (Math.abs(len - target) > 0.02 && Math.abs(len / target - 1) <= 0.031) {
    const f = len / target; await P.applyTargets(0, len, b => D.stretch(b, f), { newDur: target, trim: true }); joins = joins.map(x => x / f); nudge = (f - 1) * 100;
  }
  O.lastCuts = joins; len = P.end();
  let msg = `${target < end ? 'Cut' : 'Extended'} from ${fmt(end)} to ${fmt(len)}. `;
  if (plan.method === 'cut') msg += `Took out ${list(names)} and joined ${names.length > 1 ? 'them' : 'it'} on matching counts. The real ending is still there`;
  else if (plan.method === 'repeat') msg += `Repeated ${list([...new Set(names)])} on matching counts`;
  else msg += `It plays from the start and fades out over the last ${secs(plan.fade)}`;
  if (Math.abs(nudge) > 0.05) msg += `. Changed the speed by ${Math.abs(nudge).toFixed(1)}% so it lands exactly on time`;
  else if (len < target - 0.2) msg += `. That’s ${secs(target - len)} under your limit`;
  return { msg, cuts: joins, fit: true };
}
O.recut = async function () {
  const F = O.fit; if (!F || !F.plans || F.plans.length < 2) throw new Error('I don’t have a cut to change yet. Tell me a length first, like “cut to 2:30”.');
  const next = (F.at + 1) % F.plans.length; const i = P.history.stack.indexOf(F.before); if (i < 0) throw new Error('That was too many changes ago. Tell me the length again, like “cut to 2:30”.');
  P.restore(F.before); F.at = next; O.fit = F;
  const r = await applyPlan(await O.songMix());
  return { ...r, msg: `Here’s option ${next + 1} of ${F.plans.length}. ` + r.msg };
};

// ---------- Make it sound good ----------
O.polish = async function (opts = {}) {
  need(); const notes = [], had = P.targets; P.targets = [];
  try {
    let mix = await O.songMix(); const r = D.findAudible(await P.renderMix(), -50), end = P.end();
    if (!r) throw new Error('The song seems to be silent.');
    if (!opts.keepLength) {
      const h = r.start > 0.35 ? r.start - 0.03 : 0, e = r.end < end - 0.8 ? r.end + 0.2 : end;
      if (h || e < end) { P.arrange([[h, e]]); notes.push('trimmed the silence'); mix = await O.songMix(); }
    }
    if (!opts.noFade) { const L = mix.duration, tail = D.rmsDb(mix, L - 0.12, L), body = D.rmsDb(mix); if (tail > body - 9) { const d = Math.min(3, L * 0.03); await P.applyTargets(L - d, L, b => D.fade(b, 0, d), { xf: 0 }); notes.push('smoothed the sudden ending'); mix = await O.songMix(); } }
    const tone = await J.dsp('toneCheck', mix), l0 = await J.dsp('lufs', mix), g = O.settings.lufs - l0;
    if (tone.eq.length) notes.push(...tone.why);
    if (tone.eq.length || Math.abs(g) > 0.4) { await P.applyTargets(0, P.end(), b => J.dsp('finish', b, tone.eq, g), { xf: 0, trim: true }); if (Math.abs(g) > 0.4) notes.push(`${g > 0 ? 'brought the volume up' : 'eased the volume down'} to show level`); }
    if (!notes.length) return { msg: 'I checked the volume, tone, start and ending, and it’s already in good shape, so I left it alone.', nochange: true };
    return `Polished it: ${list(notes)}`;
  } finally { P.targets = had.filter(id => P.track(id)); }
};

// ---------- Count-in ----------
O.countIn = async function (style, beats) {
  need(); style = style || O.settings.countStyle; const old = P.S.tracks.find(x => x.kind === 'count');
  if (old) P.S.tracks = P.S.tracks.filter(x => x !== old);
  const bt = await O.ensureBeats(), cy = bt ? bt.cycle || 8 : 8; beats = beats === 'full' || beats > cy / 2 ? cy : cy / 2;
  const p = bt ? bt.t.length > 2 ? bt.t[Math.min(4, bt.t.length - 1)] - bt.t[Math.min(3, bt.t.length - 2)] : bt.period : 0.5;
  const mix = await O.songMix(), r = D.findAudible(mix, -45), m = r ? r.start : 0;
  let b0 = m; if (bt) { const k = bt.t.findIndex(x => x >= m - p * 0.3); if (k >= 0) b0 = bt.t[k]; }
  const G = Math.max(0, beats * p - b0 + 0.05); if (G > 0.01) { const tg = P.targets; P.targets = []; O.insertSilence(0, G); P.targets = tg; } b0 += G;
  const all = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'], words = all.slice(cy - beats, cy);
  let sounds = null, used = style;
  if (style === 'voice' && window.native && window.native.tts) {
    try {
      const wavs = await window.native.tts(words);
      if (wavs) { sounds = []; for (const w of wavs) { let b = await P.decode(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength)); const f = D.findAudible(b, -40); if (f) b = D.slice(b, Math.max(0, f.start - 0.01), f.end); if (b.duration > p * 0.95) b = await D.stretch(b, Math.min(1.8, b.duration / (p * 0.92))); sounds.push(D.normalizePeak(b, -2)); } }
    } catch (e) { sounds = null; }
  }
  if (!sounds) { used = style === 'clap' ? 'clap' : 'click'; const s = await D.makeSfx(used); sounds = words.map((_, i) => i ? D.gain(s, 0.75) : s); }
  const t = P.addTrack('Count-in', { kind: 'count' }); t.color = '#ffd166'; P.S.tracks.splice(P.S.tracks.indexOf(t), 1); P.S.tracks.unshift(t);
  words.forEach((w, i) => P.addClip(t, P.addBuffer(sounds[i]), Math.max(0, b0 - (beats - i) * p), String(all.indexOf(w) + 1)));
  return `${old ? 'Replaced the count-in with' : 'Added'} “${words.map(w => all.indexOf(w) + 1).join(', ')}” ${used === 'voice' ? 'spoken' : used === 'clap' ? 'as claps' : 'as clicks'}, right on the beat before the music${G > 0.05 ? `. That makes the whole track ${fmt(P.end())}` : ''}${used !== style ? '. The computer’s voice wasn’t available, so I used clicks' : ''}`;
};

// ---------- Sound effects ----------
O.sfx = async function (key, at, alignEnd = false) {
  need(); const s = await D.makeSfx(key), lb = D.SFX[key].label;
  let t = P.S.tracks.find(x => x.kind === 'sfx'); if (!t) { t = P.addTrack('Sound FX', { kind: 'sfx' }); t.color = '#ff6b9a'; }
  const ends = alignEnd || ['riser', 'swell', 'drumroll'].includes(key), start = Math.max(0, ends ? at - s.duration : at);
  P.addClip(t, P.addBuffer(s), start, lb);
  return `Added ${/^(thunder|applause)/i.test(lb) ? '' : /^[aeiou]/i.test(lb) ? 'an ' : 'a '}${lb.toLowerCase()} ${ends ? 'leading up to' : 'at'} ${fmt(at)}`;
};
O.findFx = function (key) { const out = []; for (const t of P.S.tracks) if (t.kind === 'sfx') for (const c of t.clips) if (!key || c.name === D.SFX[key].label) out.push({ t, c }); return out; };
O.fxEdit = async function (key, act, val) {
  const f = O.findFx(key), nm = key ? D.SFX[key].label.toLowerCase() : 'sound effect'; if (!f.length) throw new Error(`There’s no ${nm} in this song yet.`);
  if (act === 'del') { for (const { t, c } of f) t.clips = t.clips.filter(x => x !== c); P.S.tracks = P.S.tracks.filter(t => t.kind !== 'sfx' || t.clips.length); return `Removed ${f.length > 1 ? `all ${f.length} ${nm}${/s$|sh$/.test(nm) ? 'es' : 's'}` : 'the ' + nm}`; }
  if (act === 'gain') { for (const { c } of f) c.buf = P.addBuffer(D.gainLimit(D.slice(P.buf(c.buf), c.off, c.off + c.dur), D.dbToGain(val))), c.off = 0; return `Made the ${nm} ${val > 0 ? 'louder' : 'quieter'}`; }
  const l = f[f.length - 1]; l.c.start = P.q(Math.max(0, val)); l.t.clips.sort((x, y) => x.start - y.start); return `Moved the ${nm} to ${fmt(val)}`;
};

// ---------- Mix builder ----------
O.mixTracks = async function (order, xf = 3, beatmatch = false) {
  need();
  const tracks = (order || P.S.tracks.filter(t => t.clips.length && t.kind === 'audio' && !t.mute).sort((a, b) => a.clips[0].start - b.clips[0].start).map(t => t.id)).map(id => P.track(id)).filter(Boolean);
  if (tracks.length < 2) throw new Error('There’s only one song here. Add another with “Add song”, then ask me to mix them.');
  const songs = [];
  for (const t of tracks) { const b = P.renderTrackRange(t, t.clips[0].start, P.trackEnd(t)), r = D.findAudible(b, -48); songs.push({ t, buf: r ? D.slice(b, r.start, r.end) : b }); }
  for (const s of songs) s.an = await J.listen('analyze', s.buf);
  const base = songs[0].an.beat ? songs[0].an.beat.bpm : null; let matched = 0;
  if (beatmatch && base) for (const s of songs.slice(1)) { const b = s.an.beat; if (!b) continue; let f = base / b.bpm; if (f > 1.45) f /= 2; else if (f < 0.7) f *= 2; if (Math.abs(f - 1) > 0.004 && Math.abs(f - 1) < 0.22) { s.buf = await D.stretch(s.buf, f); b.t = b.t.map(x => x / f); b.period /= f; s.an.sections.forEach(x => { x.a /= f; x.b /= f; }); matched++; } }
  // same loudness for every song, then overlap them with count 1 landing on count 1
  for (const s of songs) { const l = await J.dsp('lufs', s.buf); s.buf = await J.dsp('gainLimit', s.buf, D.dbToGain(Math.max(-9, Math.min(9, O.settings.lufs - l)))); }
  let pos = 0; const mk = []; let T = [], C = [], secs = []; 
  songs.forEach((s, i) => {
    let st = pos; const prev = songs[i - 1];
    if (i) {
      st = Math.max(prev.st + 1, pos - xf);
      const a = prev.an.beat, b = s.an.beat;
      if (a && b && xf >= 1) { const b1 = b.t[Math.max(0, b.c.indexOf(1))], ones = a.t.filter((_, k) => a.c[k] === 1).map(x => x + prev.st), aim = st + b1; const o = ones.reduce((m, x) => Math.abs(x - aim) < Math.abs(m - aim) ? x : m, 1e9); if (Math.abs(o - aim) < a.period * 4.5 && o - b1 > prev.st) st = o - b1; }
      const ov = Math.max(0.03, pos - st); prev.buf = D.fade(prev.buf, 0, Math.min(ov, prev.buf.duration), 'smooth'); s.buf = D.fade(s.buf, Math.min(ov, s.buf.duration / 2), 0, 'smooth');
    }
    s.st = P.q(st); pos = s.st + s.buf.duration;
  });
  songs.forEach((s, i) => {
    s.t.clips = []; s.t.env = []; P.addClip(s.t, P.addBuffer(s.buf), s.st, s.t.name); mk.push({ id: P.nid('m'), t: s.st, name: s.t.name });
    const lim = i + 1 < songs.length ? songs[i + 1].st : 1e9; if (s.an.beat) s.an.beat.t.forEach((x, k) => { if (x + s.st < lim) { T.push(x + s.st); C.push(s.an.beat.c[k]); } });
    s.an.sections.forEach(x => { if (x.a + s.st < lim - 1) secs.push({ type: x.type, a: x.a + s.st, b: Math.min(lim, x.b + s.st) }); });
  });
  P.S.markers = mk; P.S.sections = secs; P.S.beat = songs[0].an.beat ? { ...songs[0].an.beat, t: T, c: C } : null; O.lastCuts = songs.slice(1).map(s => s.st);
  return `Blended ${songs.length} songs into one ${fmt(P.end())} mix with ${secs2(xf)} crossfades, lined up on count 1 and matched in volume${matched ? `, all at about ${Math.round(base)} BPM` : ''}. Each song is still on its own track, so you can keep adjusting`;
};
function secs2(x) { return `${Math.round(x * 10) / 10}-second`; }

// ---------- Markers, loop, recording ----------
O.addMarker = function (t, name) { name = name || `Marker ${P.S.markers.length + 1}`; P.S.markers.push({ id: P.nid('m'), t, name }); P.S.markers.sort((a, b) => a.t - b.t); return `Marked ${fmt(t)} as “${name}”`; };
O.setLoop = function (a, b) {
  [a, b] = clampRange(a, b); const w = where(a, b), bt = P.S.beat;
  if (bt && b - a > bt.period * 3) { const i = A.nearestBeat(bt, a), j = A.nearestBeat(bt, b); if (Math.abs(bt.t[i] - a) < bt.period * 0.6) a = bt.t[i]; if (Math.abs(bt.t[j] - b) < bt.period * 0.6) b = bt.t[j]; }
  P.S.loop = { on: true, a, b }; return `Looping ${w} for practice. The song itself isn’t changed`;
};
O.addRecording = function (buf, at) {
  let t = P.S.tracks.find(x => x.kind === 'voice'); if (!t) { t = P.addTrack('Voice-over', { kind: 'voice' }); t.color = '#a58bff'; }
  P.addClip(t, P.addBuffer(buf), at, 'Recording'); return `Recorded ${secs(buf.duration)} of voice at ${fmt(at)}`;
};
window.Ops = O;
})();
