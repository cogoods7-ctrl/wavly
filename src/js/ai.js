/* Wavly — offline AI assistant: understands plain-English editing requests and performs them. */
(function () {
'use strict';
const P = window.Project, O = window.Ops, D = window.DSP;
const AI = {};
const fmt = O.fmt;

// ---------- Text normalisation ----------
const SMALL = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
AI.normalize = function (s) {
  s = ' ' + String(s).toLowerCase() + ' ';
  s = s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-');
  s = s.replace(/\b(please|pls|plz|can you|could you|would you|will you|i want you to|i'd like you to|i would like you to|i need you to|i want to|i need to|i need|i want|for me|go ahead and|just)\b/g, ' ');
  s = s.replace(/\b(twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)[\s-](one|two|three|four|five|six|seven|eight|nine)\b/g, (m, a, b) => String(TENS[a] + SMALL[b]));
  s = s.replace(/\b(twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)\b/g, m => String(TENS[m]));
  s = s.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/g, m => String(SMALL[m]));
  s = s.replace(/(\d+) point (\d+)/g, '$1.$2');
  s = s.replace(/\b(?:a|1) minute and a half\b/g, '90 seconds').replace(/\bhalf a minute\b/g, '30 seconds');
  s = s.replace(/\bhalf a second\b/g, '0.5 seconds').replace(/\b(\d+) and a half (minutes?|seconds?|semitones?|counts?)/g, (m, n, u) => `${+n + 0.5} ${u}`);
  s = s.replace(/\ba couple(?: of)?\b/g, '2').replace(/\ba few\b/g, '3');
  s = s.replace(/\ba (second|minute)\b/g, '1 $1').replace(/\ban? (half[- ]?step|semitone|whole[- ]?step|octave|bar|measure|beat)\b/g, '1 $1');
  s = s.replace(/\b(?:an?|1)\s+(?:8|eight)[- ]?counts?\b/g, '1 eightcount');
  s = s.replace(/(?<!\d\W{0,2})\b(\d+(?:\.\d+)?)\s+(?:8|eight)[- ]?counts?\b/g, '$1 eightcount');
  s = s.replace(/\bsec\b/g, 'second').replace(/\bmins?\b/g, 'minute');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
};

// ---------- Time parsing ----------
AI.findTimes = function (s) {
  const out = [];
  const mask = s.split('');
  const take = (re, fn) => {
    re.lastIndex = 0; let m;
    while ((m = re.exec(s))) {
      const i = m.index, j = i + m[0].length;
      if (mask.slice(i, j).some(c => c === '\u0000')) continue;
      const v = fn(m);
      if (v == null || !isFinite(v.t)) continue;
      out.push({ ...v, i, j });
      for (let k = i; k < j; k++) mask[k] = '\u0000';
    }
  };
  const period = P.S.beat ? P.S.beat.period : 0.5;
  take(/\b(\d{1,2}):(\d{1,2}(?:\.\d+)?)\b/g, m => ({ t: +m[1] * 60 + +m[2], kind: 'clock' }));
  take(/\b(\d+(?:\.\d+)?)\s*(?:minutes?|m)\s*(?:and\s*)?(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)\b/g, m => ({ t: +m[1] * 60 + +m[2], kind: 'dur' }));
  take(/\b(\d+(?:\.\d+)?)\s*(?:minutes?)\b/g, m => ({ t: +m[1] * 60, kind: 'dur' }));
  take(/\b(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)\b/g, m => ({ t: +m[1], kind: 'dur' }));
  take(/\b(\d+(?:\.\d+)?)\s*(?:ms|milliseconds?)\b/g, m => ({ t: +m[1] / 1000, kind: 'dur' }));
  take(/\b(\d+(?:\.\d+)?)\s*eightcounts?\b/g, m => ({ t: +m[1] * 8 * period, kind: 'beats', beats: +m[1] * 8 }));
  take(/\b(\d+(?:\.\d+)?)\s*(?:counts?|beats?)\b/g, m => ({ t: +m[1] * period, kind: 'beats', beats: +m[1] }));
  take(/\b(\d+(?:\.\d+)?)\s*(?:bars?|measures?)\b/g, m => ({ t: +m[1] * 4 * period, kind: 'beats', beats: +m[1] * 4 }));
  out.sort((a, b) => a.i - b.i);
  return out;
};
AI.usesBeats = s => /eightcount|\bcounts?\b|\bbeats?\b|\bbars?\b|\bmeasures?\b|\bbpm\b|on the beat/.test(s);

// Bare number as a length (e.g. "cut to 145" or "cut to 2.25" meaning 2:25)
function bareLength(c) {
  let m = c.match(/\b(\d)\.(\d\d)\b/);
  if (m && +m[2] < 60) return +m[1] * 60 + +m[2];
  m = c.match(/\b(?:to|under|within|at most|than|max(?:imum)?|be|exactly)\s+(\d{2,3}(?:\.\d+)?)\b(?!\s*%)/);
  if (m && +m[1] >= 15) return +m[1];
  return null;
}

// ---------- Range / point resolution ----------
function introLen() { const b = P.S.beat; return b ? Math.min(P.end() / 3, b.first + 16 * b.period) : Math.min(15, P.end() / 6); }
function outroLen() { const b = P.S.beat; return b ? Math.min(P.end() / 3, 16 * b.period) : Math.min(15, P.end() / 6); }
function markerTime(c) {
  const m = c.match(/marker\s+(?:called\s+|named\s+)?["']?([a-z0-9 ]+?)["']?(?:\s|$)/);
  if (!m) return null;
  const k = P.S.markers.find(x => x.name.toLowerCase().includes(m[1].trim()));
  return k ? k.t : null;
}
const SEL_RE = /\b(this|the|my)\s+(selection|selected (part|section|area|bit)|highlighted (part|section|area|bit)?|part|section|bit|piece|clip)\b|\bwhat i (selected|highlighted)\b|\bselected\b|\bhighlighted\b/;
AI.range = function (c, times) {
  times = times || AI.findTimes(c);
  const end = P.end();
  const hasSel = P.sel.b - P.sel.a > 0.01;
  if (/\b(whole|entire|full) (song|thing|track|mix|piece|routine|file)\b|\beverything\b|\ball of it\b/.test(c)) return [0, end];
  if (times.length >= 2) {
    const between = c.slice(times[0].j, times[1].i);
    if (/^\s*(to|-|through|thru|until|till|and)\s*$/.test(between) || /\b(from|between)\b/.test(c.slice(0, times[0].i))) {
      return [times[0].t, times[1].t];
    }
  }
  if (times.length >= 1) {
    const t = times[0], before = c.slice(0, t.i);
    if (/\b(first|opening|beginning|initial)\s*$/.test(before) || /\b(first|opening)\b/.test(before.slice(-20))) return [0, t.t];
    if (/\b(last|final|closing|ending|end)\s*$/.test(before) || /\b(last|final)\b/.test(before.slice(-20))) return [Math.max(0, end - t.t), end];
    if (/\b(after|from|starting at|beginning at|past)\s*$/.test(before) && !/\bto\b/.test(c.slice(t.j))) return [t.t, end];
    if (/\b(before|until|till|up to|up until)\s*$/.test(before)) return [0, t.t];
    if (/\b(from|starting at)\s*$/.test(before) && /\bto the end\b/.test(c)) return [t.t, end];
  }
  if (/\bto the end\b/.test(c) && times.length === 1) return [times[0].t, end];
  if (SEL_RE.test(c) && hasSel) return [P.sel.a, P.sel.b];
  if (/\bthe (middle|center)\b|\bmiddle (part|section)\b/.test(c)) return [end / 3, 2 * end / 3];
  if (/\b(the )?(intro|beginning|start|opening)\b/.test(c) && !/\bat the (beginning|start)\b/.test(c)) return [0, introLen()];
  if (/\b(the )?(outro|ending|end)\b/.test(c) && !/\b(at|to) the end\b/.test(c)) return [end - outroLen(), end];
  const mt = markerTime(c);
  if (mt != null) return [mt, end];
  return null;
};
AI.point = function (c, times) {
  times = times || AI.findTimes(c);
  const end = P.end();
  if (/\b(at|to|on) the (very )?(end|ending)\b|\bat the end of the song\b/.test(c)) return end;
  if (/\b(at|to|on) the (very )?(start|beginning|top)\b|\bbefore the (song|music)\b/.test(c)) return 0;
  if (/\b(here|the playhead|the cursor|where i am|where the line is)\b/.test(c)) return P.playhead;
  const mt = markerTime(c);
  if (mt != null) return mt;
  const at = times.find(t => /\b(at|@|around|by|from|on)\s*$/.test(c.slice(0, t.i)));
  if (at) return at.t;
  if (times.length === 1 && times[0].kind === 'clock') return times[0].t;
  return null;
};
function durOf(c, times, def) {
  const t = times.find(t => /\b(over|for|lasting|of|across|in)\s*$/.test(c.slice(0, t.i))) || times.find(t => t.kind !== 'clock' && /^\s*(of|long|fade|pause|gap|silence)/.test(c.slice(t.j)));
  return t ? t.t : def;
}
function defaultRange(c, times) {
  const r = AI.range(c, times);
  if (r) return r;
  if (P.sel.b - P.sel.a > 0.01) return [P.sel.a, P.sel.b];
  return [0, P.end()];
}
const has = (c, re) => re.test(c);

// ---------- Intents ----------
const POLISH_RE = /\bsound(s|ing)? (good|great|better|nice|right|professional|pro|clean|smooth|natural|seamless|polished|amazing|perfect)\b|\bpolish\b|\bclean (it|this|that)? ?up\b|\bmake (it|this) (smooth|seamless|clean|professional|nice|flow)\b|\bsmooth (it )?out\b|\btidy\b|\bmaster (it|this)\b|\bflows? (well|nicely|naturally)\b|\bnatural(ly)?\b|\bseamless(ly)?\b/;
const SFX_MAP = [
  [/\b(whoosh|swoosh|swish|woosh)\b/, 'whoosh'], [/\b(riser|uplifter|build[- ]?up|rise)\b/, 'riser'], [/\b(downlifter|down sweep|fall)\b/, 'downlifter'],
  [/\b(boom|bass drop|sub drop|thud)\b/, 'boom'], [/\b(impact|hit|slam|crash)\b/, 'impact'], [/\b(record )?scratch\b/, 'scratch'],
  [/\b(rewind|wind back|tape stop)\b/, 'rewind'], [/\bclaps?\b/, 'clap'], [/\b(finger )?snaps?\b/, 'snap'], [/\b(cymbal|swell)\b/, 'swell'],
  [/\b(air ?horn|horn)\b/, 'airhorn'], [/\b(ding|bell|chime)\b/, 'ding'], [/\b(laser|zap|pew)\b/, 'laser'], [/\b(woodblock|click|tick)\b/, 'click']
];
const EFFECTS = [
  [/\b(underwater)\b/, 'underwater'], [/\b(muffled?|muffle|far away|next room|distant)\b/, 'muffled'],
  [/\b(telephone|phone call|on the phone)\b/, 'telephone'], [/\b(radio|walkie[- ]talkie|old timey|old[- ]time)\b/, 'radio'],
  [/\b(less|reduce|cut|lower|turn down) (the )?bass\b|\bbass (down|cut)\b|\btoo boomy\b/, 'less bass'],
  [/\bbass ?boost\b|\bboost (the )?bass\b|\bmore bass\b|\b(louder|bigger|heavier|fatter) bass\b|\bbassier\b|\bbass up\b|\bturn up the bass\b/, 'bass boost'],
  [/\b(treble|brighter|more highs|crisp(er)?|sparkle|airy)\b/, 'brighter'], [/\bwarm(er)?\b/, 'warmer'],
  [/\b(clearer|clarity|clear up|hear the) (vocals?|voice|singing|lyrics|words)\b|\bvocals? (clearer|stand out|pop)\b/, 'vocal clarity'],
  [/\b(small|tiny|phone|laptop|bluetooth|portable|cheap) speakers?\b|\bspeaker in the studio\b/, 'small speakers'],
  [/\b(big room|gym|auditorium|stage|theater|theatre|competition hall|arena)\b/, 'big room'],
  [/\b(rumble|hum)\b/, 'remove rumble']
];

const intents = [];
const I = (name, test, run) => intents.push({ name, test, run });

I('undo', c => /^(undo|go back|revert|take (that|it) back|never ?mind|nevermind|cancel that)\b/.test(c), async () => {
  if (!P.canUndo()) return { msg: 'Nothing to undo.', nochange: true };
  const label = P.history.stack[P.history.idx].label; P.undo();
  return { msg: `Undid “${label}”`, nochange: true };
});
I('redo', c => /^redo\b/.test(c), async () => {
  if (!P.canRedo()) return { msg: 'Nothing to redo.', nochange: true };
  P.redo(); return { msg: 'Redid the last change', nochange: true };
});
I('help', c => /^(help|what can you do|what do you do|how do (i|you) use|examples?|commands?)\b/.test(c), async () => ({ msg: 'help', help: true, nochange: true }));
I('bpm?', c => /\b(what|whats|what's|how fast|tell me|find|detect|get|show)\b.*\b(bpm|tempo|beats per minute|speed of)\b/.test(c) && !/\b(mix|match|change|set|slow|speed up|faster|slower)\b/.test(c) || /^(bpm|tempo)\??$/.test(c), async () => {
  const r = await O.detectBeats();
  return { msg: r + (P.S.beat ? `. Each 8-count is ${fmt(P.S.beat.period * 8)}.` : ''), nochange: true, beats: true };
});
I('length?', c => /(how long|what('s| is) the (length|duration|time)|length\?|duration\?)/.test(c), async () => ({ msg: `The song is ${fmt(P.end())} long.`, nochange: true }));
I('stop', c => /^(stop|pause)( playing| playback| it| the music)?$/.test(c), async (c, ctx) => { ctx.ui.stop(); return { msg: 'Stopped', nochange: true }; });
I('play', c => /^(play|preview|listen|let me hear|start playing|start the music)\b/.test(c), async (c, ctx) => {
  const times = AI.findTimes(c); const r = AI.range(c, times); const p = AI.point(c, times);
  const from = r ? r[0] : (p != null ? p : (/\b(beginning|start|top)\b/.test(c) ? 0 : P.playhead));
  ctx.ui.play(from);
  return { msg: `Playing from ${fmt(from)}`, nochange: true };
});
I('countin', c => /\bcount[- ]?ins?\b|5\W*6\W*7\W*(8|eightcount)|\bcount (it|us|them|me|the dancers) (in|off)\b|\bcountdown\b|\b1 (through|to|-) 8\b|\b1\W*2\W*3\W*4\W*5\W*6\W*7\W*8\b/.test(c), async (c) => {
  const style = /\bclaps?\b/.test(c) ? 'clap' : /\b(click|woodblock|metronome|beep|tick)\b/.test(c) ? 'click' : /\b(voice|say|spoken|speak|talk|saying)\b/.test(c) ? 'voice' : null;
  const beats = /\b(full|whole|entire) (8|eightcount)\b|\b(full|whole|entire) 8[- ]?counts?\b|\b1 (through|to|-) 8\b|\b1\W*2\W*3\W*4\W*5\W*6\W*7\W*8\b|\b1 eightcount\b|(?<!7\W{1,2})\b8 beats?\b/.test(c) ? 8 : 4;
  return O.countIn(style, beats);
});
I('export', c => /\b(export|save (it |this |the (song|file|audio|music|track) )?as|download|bounce|render)\b|\bmp3\b|\bwav\b/.test(c) && !/\bproject\b/.test(c), async (c, ctx) => {
  const format = /\bwav\b/.test(c) ? 'wav' : 'mp3';
  ctx.after.push(() => ctx.ui.exportDialog({ format }));
  return { msg: `Opening export as ${format.toUpperCase()}…`, nochange: true };
});
I('saveproj', c => /\bsave\b.*\bproject\b|^save( it| this| my work)?$/.test(c), async (c, ctx) => { ctx.after.push(() => ctx.ui.saveProject()); return { msg: 'Saving the project…', nochange: true }; });
I('counts', c => /\b(show|turn on|display|hide|turn off)\b.*\b(counts|beats|grid|8 ?counts)\b/.test(c), async (c, ctx) => {
  const on = !/\b(hide|turn off)\b/.test(c);
  await O.ensureBeats(); ctx.ui.setCounts(on);
  return { msg: on ? `Showing the 8-counts${P.S.beat ? ` (${Math.round(P.S.beat.bpm)} BPM)` : ''}` : 'Hid the counts', nochange: true, beats: true };
});
I('countone', c => /\b(count|the) ?1 (is|starts|should be|lands)\b|\bset (the )?(count )?(1|one)\b|\bstart (the )?counts? (at|from)\b/.test(c), async (c) => {
  await O.ensureBeats();
  const p = AI.point(c); if (p == null) throw new Error('Tell me where count 1 is, e.g. “count 1 is at 0:12”.');
  return O.setCountOne(p);
});
I('marker', c => /\b(marker|bookmark|flag|label)\b/.test(c) && /\b(add|put|place|drop|set|make|create|mark)\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  const p = AI.point(c, times) ?? (times[0] ? times[0].t : P.playhead);
  const n = c.match(/\b(?:called|named|labell?ed|for|as|saying)\s+["']?(.+?)["']?$/);
  return O.addMarker(p, n ? n[1].replace(/\b(at|on)\s+\d.*$/, '').trim().replace(/^\w/, x => x.toUpperCase()) : null);
});
I('sfx', c => SFX_MAP.some(([re]) => re.test(c)) && (/\b(add|put|insert|drop|throw|place|give|stick|include|use|play)\b/.test(c) || /\b(at|on)\b/.test(c)) && !/\bfade\b/.test(c), async (c) => {
  const keys = SFX_MAP.filter(([re]) => re.test(c)).map(([, k]) => k);
  const times = AI.findTimes(c);
  let points;
  if (/\b(cuts?|transitions?|joins?|edits?|where you cut|each cut|every cut)\b/.test(c)) {
    if (!O.lastCuts.length) throw new Error('I haven’t made any cuts yet in this song — tell me a time instead, like “add a whoosh at 1:05”.');
    points = O.lastCuts.slice();
  } else {
    const p = AI.point(c, times);
    points = [p != null ? p : (times[0] ? times[0].t : P.playhead)];
  }
  const atEnd = /\b(at|to|on) the (very )?end\b/.test(c);
  const msgs = [];
  const centered = /\b(cuts?|transitions?|joins?|edits?)\b/.test(c);
  for (const k of keys.slice(0, 2)) for (const p of points) {
    // transition sounds peak right on the cut
    const at = centered && ['whoosh', 'rewind', 'scratch'].includes(k) ? Math.max(0, p - D.SFX[k].sec * (k === 'whoosh' ? 0.55 : 0.85)) : p;
    msgs.push(await O.sfx(k, at, atEnd && !['boom', 'impact', 'airhorn', 'ding'].includes(k)));
  }
  return msgs.join('; ');
});
I('vocals', c => /\b(vocals?|voice|singing|singer|lyrics|words)\b/.test(c) && /\b(remove|take out|get rid of|cut out|delete|reduce|lower|kill|strip|no|without|less|quieter|mute)\b/.test(c) && !/\b(word|swear|curse|cuss)\b.*\bat\b|\d:\d/.test(c) || /\b(instrumental|karaoke|minus one)\b/.test(c), async (c) => {
  const [a, b] = defaultRange(c, AI.findTimes(c));
  const strength = /\b(reduce|lower|less|quieter|a little|partly|some)\b/.test(c) ? 0.65 : 1;
  return O.vocalReduce(a, b, strength);
});
I('censor', c => /\b(mute|bleep|censor|silence)\b/.test(c) && (/\b(word|words|swear|curse|cuss|bad|explicit|lyric)\b/.test(c) || AI.findTimes(c).length >= 1) && !/\b(add|insert|put)\b.*\bsilence\b/.test(c) && !/\btrack\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  let r = AI.range(c, times);
  if (!r) {
    const p = AI.point(c, times) ?? (times[0] && times[0].t);
    if (p != null) r = [p, p + 0.6];
    else if (P.sel.b - P.sel.a > 0.01) r = [P.sel.a, P.sel.b];
  }
  if (!r) throw new Error('Tell me where the word is (e.g. “bleep 1:02.4 to 1:03”) or drag across it on the timeline and say “mute this”.');
  const mode = /\bbleep\b/.test(c) ? 'bleep' : /\brevers/.test(c) ? 'reverse' : /\bmute|silence\b/.test(c) ? 'mute' : null;
  return O.censor(r[0], r[1], mode);
});
I('silence+', c => /\b(add|insert|put|give|leave|include|need|want)\b/.test(c) && /\b(silence|pause|gap|space|quiet|rest|break|breath|dead air|nothing)\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  const dur = durOf(c, times, null) ?? (times.find(t => t.kind !== 'clock') || {}).t ?? 2;
  let at = AI.point(c, times.filter(t => t.t !== dur || t.kind === 'clock'));
  if (at == null) at = /\b(after|end)\b/.test(c) ? P.end() : 0;
  return O.insertSilence(at, dur);
});
I('silence-', c => /\b(trim|remove|cut|delete|get rid of|take out|lose|kill)\b/.test(c) && /\b(silence|silent|dead air|quiet (part|bit|space|gap)s?|empty space|blank space|gap)\b/.test(c), async () => O.trimSilence());
I('mix', c => (/\b(mix|combine|join|stitch|medley|merge|blend)\b/.test(c) && /\b(songs?|tracks?|together|all|them|these|medley|mix)\b/.test(c)) || /\bcrossfade (them|the songs|between|all|into)\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  const xf = durOf(c, times, null) ?? (times[0] ? times[0].t : 3);
  const bm = /\b(beat ?match|same (tempo|bpm|speed)|match (the )?(tempo|bpm|beats?|speed)|on beat)\b/.test(c);
  return O.mixTracks(null, Math.max(0.2, Math.min(15, xf)), bm);
});
I('ramp', c => /\b(gradual(ly)?|ramp|ritard|ritardando|accelerando|wind(s|ing)? down|slowly (slow|speed)|build (up )?speed|slow(s|ing)? down (at|toward|towards|into) the end|speed(s|ing)? up (at|toward|towards|into) the end|tempo ramp|speed ramp)\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  const slow = /\b(slow|wind|ritard|decelerat|down)\b/.test(c) && !/\bspeed(s|ing)? up\b/.test(c);
  let r = AI.range(c, times);
  if (!r) { const L = Math.min(P.end() / 4, P.S.beat ? P.S.beat.period * 16 : 8); r = /\b(start|beginning|intro)\b/.test(c) ? [0, L] : [P.end() - L, P.end()]; }
  const pm = c.match(/(\d+(?:\.\d+)?)\s*(%|percent)/);
  const to = pm ? (+pm[1] > 40 ? +pm[1] / 100 : (slow ? 1 - +pm[1] / 100 : 1 + +pm[1] / 100)) : (slow ? 0.7 : 1.3);
  return O.ramp(r[0], r[1], 1, to);
});
I('length', c => {
  if (/\b(fade|slow|speed|faster|slower|tempo|pitch|key|volume|louder|quieter)\b/.test(c) && !/\b(cut|trim|shorten|length|long)\b/.test(c)) return false;
  const lenVerb = /\b(cut|trim|shorten|chop|edit|make|get|bring|reduce|fit|keep|extend|lengthen|stretch|it should be|needs? to be|has to be)\b/.test(c);
  const lenWord = /\b(to|down to|under|within|into|in|at most|no (longer|more) than|max(imum)?|below|exactly|be|long|length|limit|time limit|less than)\b/.test(c);
  const makeIt = /^(make|get|cut|trim|bring|edit|shorten|chop) (it|this|the song|the music|the track|my song)( down)?\s+(\d|to\b)/.test(c);
  if (!(lenVerb && lenWord) && !makeIt && !/\b(long|length|time limit)\b/.test(c)) return false;
  if (/\b(from|between|first|last|final|after|before|out|middle|intro|ending|outro|silence|gap|pause)\b/.test(c)) return false;
  const times = AI.findTimes(c).filter(t => t.kind !== 'beats');
  return times.length === 1 || (times.length === 0 && bareLength(c) != null);
}, async (c, ctx) => {
  const times = AI.findTimes(c).filter(t => t.kind !== 'beats');
  let target = times.length ? times[0].t : bareLength(c);
  if (/\bunder|less than|below\b/.test(c)) target -= 0.5;
  const hard = /\b(hard cut|just (cut|stop|end)|straight cut|chop (it )?off|end (it )?(right )?at|stop (it )?at|cut (it )?off)\b/.test(c);
  const fade = /\bfade|fading\b/.test(c);
  const msg = await O.fitLength(target, { hard, fade });
  ctx.didLength = true;
  const out = [msg];
  if (POLISH_RE.test(c)) { out.push(await O.polish({ noFade: true, keepLength: true })); ctx.polished = true; }
  return out.join('. ');
});
I('fade', c => /\bfad(e|es|ed|ing)\b|\bfade-?(in|out)\b/.test(c) || /\bend (it |the song )?with a fade\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  const both = /\bfade (it |the song |the music )?in and out\b|\bfade (in|out) and (in|out)\b|\bboth\b/.test(c);
  const dirIn = /\bfade[- ]?(it |the song |the music |this |that )?in\b|\bfades? in\b|\bfading in\b/.test(c);
  const dirOut = /\bfade[- ]?(it |the song |the music |this |that )?out\b|\bfades? out\b|\bfading out\b|\bfade (away|down|off)\b|\bend .*fade\b/.test(c) || (!dirIn && /\b(end|ending|outro|last)\b/.test(c));
  const quick = /\b(quick|fast|short|sharp)\b/.test(c), long = /\b(slow|long|gentle|gradual|smooth)\b/.test(c);
  const curve = /\blinear\b/.test(c) ? 'linear' : /\b(s[- ]?curve)\b/.test(c) ? 's' : 'smooth';
  const end = P.end();
  const res = [];
  const explicitDur = durOf(c, times, null);
  const doIn = async (r) => {
    let rr = r;
    if (!rr) { const d = explicitDur ?? (quick ? 0.75 : long ? 5 : 2); rr = [0, Math.min(d, end / 2)]; }
    res.push(await O.fadeIn(rr[0], rr[1], curve));
  };
  const doOut = async (r) => {
    let rr = r, endAfter = false;
    if (!rr) {
      const p = AI.point(c, times);
      const d = explicitDur ?? (quick ? 1 : long ? 8 : 4);
      if (p != null && p < end - 0.1 && !/\b(at|to) the end\b/.test(c)) {
        if (explicitDur == null && end - p <= 15) rr = [p, end]; else { rr = [p, Math.min(end, p + d)]; endAfter = true; }
      } else rr = [Math.max(0, end - d), end];
    } else if (rr[1] < end - 0.1) endAfter = true;
    res.push(await O.fadeOut(rr[0], rr[1], curve, endAfter));
  };
  let r = AI.range(c, times);
  if (r && r[0] === 0 && r[1] === end) r = null;
  if (both) { await doIn(null); await doOut(null); }
  else if (dirIn && !dirOut) await doIn(r);
  else await doOut(r);
  return res.join('; ');
});
I('crop', c => /\b(keep only|only keep|just keep|crop|isolate|keep just)\b/.test(c) || (/\bkeep\b/.test(c) && /\b(from|between)\b/.test(c)), async (c) => {
  const r = AI.range(c); if (!r) throw new Error('Tell me which part to keep, like “keep only 0:30 to 2:00”.');
  return O.crop(r[0], r[1]);
});
I('repeat', c => /\b(repeat|loop|again|twice|thrice|\d+ times|double)\b/.test(c) && !/\b(double (the )?speed|double time)\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  const r = AI.range(c, times) || (P.sel.b - P.sel.a > 0.01 ? [P.sel.a, P.sel.b] : null);
  const practice = /\b(practice|playback|while|keep playing|on loop|over and over|rehearse|drill)\b/.test(c) || (/\bloop\b/.test(c) && !/\b(times|twice|thrice|once|again)\b/.test(c));
  if (!r) throw new Error('Which part? Say something like “repeat 0:30 to 0:45 twice”, or drag across it on the timeline and say “repeat this”.');
  if (practice) return { msg: O.setLoop(r[0], r[1]), nochange: false };
  const m = c.match(/\b(\d+) (more )?times\b/);
  let n = /\btwice\b/.test(c) ? 2 : /\bthrice\b/.test(c) ? 3 : m ? +m[1] : 1;
  if (/\bplay\b.* (twice|2 times)\b/.test(c) && !/\bmore\b/.test(c)) n = Math.max(1, n - 1); // "play it twice" = one extra copy
  return O.repeat(r[0], r[1], Math.min(16, n));
});
I('delete', c => /\b(remove|delete|cut out|take out|get rid of|cut|chop out|chop|drop|skip|lose|eliminate|erase)\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  let r = AI.range(c, times);
  if (!r && SEL_RE.test(c) && P.sel.b - P.sel.a > 0.01) r = [P.sel.a, P.sel.b];
  if (!r && /\b(this|it|that)\b/.test(c) && P.sel.b - P.sel.a > 0.01) r = [P.sel.a, P.sel.b];
  if (!r && times.length === 1) {
    const p = times[0].t;
    if (/\b(everything|all|rest)\b.*\bafter\b/.test(c)) r = [p, P.end()];
    else if (/\b(everything|all)\b.*\bbefore\b/.test(c)) r = [0, p];
  }
  if (!r) throw new Error('Which part should I remove? Give me times (“remove 1:10 to 1:25”), say “the first 10 seconds”, or drag across it on the timeline and say “delete this”.');
  if (/\b(intro|outro|ending)\b/.test(c) && !times.length && !(P.sel.b - P.sel.a > 0.01)) {
    return { msg: O.deleteRange(r[0], r[1]) + ` (I guessed where the ${/(intro)/.test(c) ? 'intro ends' : 'ending starts'} — undo if it’s not right, or select it exactly)` };
  }
  return O.deleteRange(r[0], r[1]);
});
I('reverse', c => /\b(revers(e|ed|ing)|backwards?|play it back ?wards)\b/.test(c), async (c) => {
  const [a, b] = defaultRange(c, AI.findTimes(c));
  return O.reverse(a, b);
});
I('pitch', c => /\b(pitch|key|semitones?|half[- ]?steps?|whole[- ]?steps?|octave|transpose|chipmunk|deeper voice)\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  const down = /\b(down|lower|drop|deeper|decrease|reduce|flat)\b/.test(c);
  let n = 1, m;
  if ((m = c.match(/(\d+(?:\.\d+)?)\s*(semitones?|half[- ]?steps?|keys?|steps?|notes?)/))) n = +m[1] * (/whole/.test(m[2]) ? 2 : 1);
  else if ((m = c.match(/(\d+(?:\.\d+)?)\s*whole[- ]?steps?/))) n = 2 * +m[1];
  else if (/\bwhole[- ]?step\b/.test(c)) n = 2;
  else if ((m = c.match(/(\d+)?\s*octaves?/))) n = 12 * (+m[1] || 1);
  else if (/\b(a little|slightly|a bit)\b/.test(c)) n = 1;
  else if (/\b(a lot|way)\b/.test(c)) n = 3;
  n = Math.min(12, n);
  const [a, b] = defaultRange(c, times.filter(t => t.kind !== 'beats' || /eightcount|counts?/.test(c)));
  return O.pitch(a, b, down ? -n : n);
});
I('tempo', c => /\b(slow(er|ed|ing)?|speed( it| this| the song)? up|sped|faster|quicker|tempo|bpm|pace|half speed|double speed|half[- ]?time)\b|\d+(\.\d+)?\s*x\b|% speed|\bspeed\b/.test(c), async (c, ctx) => {
  const times = AI.findTimes(c);
  const slow = /\b(slow|slower|slowed|slowing|decrease|reduce|lower|drop)\b/.test(c);
  let f = null, m;
  const vinyl = /\b(pitch too|change (the )?pitch|like a record|vinyl|chipmunk|and pitch)\b/.test(c);
  if ((m = c.match(/(\d+(?:\.\d+)?)\s*bpm/))) {
    await O.ensureBeats();
    if (!P.S.beat) throw new Error('I couldn’t detect the current BPM, so I can’t target a BPM. Try a percentage, like “slow it to 90%”.');
    f = +m[1] / P.S.beat.bpm;
    if (f > 1.6 || f < 0.6) { const alt = f > 1 ? f / 2 : f * 2; if (alt > 0.6 && alt < 1.6) f = alt; }
  } else if ((m = c.match(/(\d+(?:\.\d+)?)\s*x\b/))) f = +m[1];
  else if (/\bhalf (the )?speed|half[- ]?time\b/.test(c)) f = 0.5;
  else if (/\bdouble (the )?speed|twice as fast\b/.test(c)) f = 2;
  else if ((m = c.match(/(to|by|at)?\s*(\d+(?:\.\d+)?)\s*(%|percent)/))) {
    const v = +m[2] / 100;
    if (m[1] === 'by' || (m[1] !== 'to' && m[1] !== 'at' && v <= 0.5)) f = slow ? 1 - v : 1 + v;
    else f = v;
  } else if (/\b(a little|a bit|a touch|slightly|tiny|a tad|little)\b/.test(c)) f = slow ? 0.95 : 1.05;
  else if (/\b(a lot|way|much|really|super|very)\b/.test(c)) f = slow ? 0.8 : 1.2;
  else f = slow ? 0.9 : 1.1;
  if (/\b(practice|practise|rehears(e|al|ing)|drill|class|warm[- ]?up)\b/.test(c) && !/\b(the song|the file|permanently|for real)\b/.test(c)) {
    const sp = Math.max(0.5, Math.min(1.5, Math.round(f * 20) / 20));
    ctx.ui.setSpeed(sp);
    return { msg: `Practice speed set to ${Math.round(sp * 100)}% — playback only, same key, and the song itself isn’t changed. (Say “slow the song down ${Math.round(Math.abs(1 - sp) * 100)}%” to change the actual file.)`, nochange: true };
  }
  const [a, b] = defaultRange(c, times);
  return O.tempo(a, b, f, vinyl);
});
I('effect', c => /\b(reverb|echo|delay|compress|compression|punch(ier|y)?|tighter)\b/.test(c) || EFFECTS.some(([re]) => re.test(c)) || /\beq\b|\bequali[sz]e\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  const [a, b] = defaultRange(c, times);
  const out = [];
  if (/\breverb|echoey|spacious|hall|cathedral|church|roomy\b/.test(c)) {
    const size = /\b(small|room|little|tight)\b/.test(c) ? 'room' : /\b(huge|big|cathedral|church|massive|epic)\b/.test(c) ? 'cathedral' : 'hall';
    const mix = /\b(lots|a lot|heavy|very|super|tons)\b/.test(c) ? 0.5 : /\b(little|subtle|light|slight|touch)\b/.test(c) ? 0.18 : 0.3;
    out.push(await O.reverb(a, b, size, mix));
  }
  if (/\b(echo|delay)\b/.test(c)) {
    const d = P.S.beat ? P.S.beat.period / 2 : 0.33;
    out.push(await O.echo(a, b, /\bon the beat\b/.test(c) && P.S.beat ? P.S.beat.period : d, /\b(long|lots|big)\b/.test(c) ? 0.55 : 0.4, 0.35));
  }
  if (/\b(compress|compression|punch(ier|y)?|tighter|more even|even out the dynamics)\b/.test(c)) out.push(await O.compress(a, b, /\b(lot|heavy|very|super)\b/.test(c) ? 0.85 : 0.55));
  for (const [re, name] of EFFECTS) if (re.test(c)) { out.push(await O.eqPreset(a, b, name)); break; }
  if (!out.length) throw new Error('I can add reverb, echo, compression, or EQ like bass boost, brighter, warmer, vocal clarity, small speakers, big room, muffled, underwater, radio, or telephone.');
  return out.join('; ');
});
I('volume', c => /\b(volume|louder|quieter|softer|gain|db|decibels?|turn (it |this |that |the song )?(up|down)|bring (it |this )?(up|down)|normali[sz]e|loudness|same (volume|level|loudness)|level(s)? out|even (out )?(the )?volume|too (loud|quiet|soft)|boost|lower|raise|amplify|duck)\b/.test(c), async (c) => {
  const times = AI.findTimes(c);
  if (/\b(normali[sz]e|loudness|same (volume|level|loudness)|level(s)? out|even (out )?(the )?volume|standard volume|consistent volume)\b/.test(c)) {
    const r = AI.range(c, times);
    return O.normalize(/\bpeak\b/.test(c) ? 'peak' : 'loudness', r ? r[0] : null, r ? r[1] : null);
  }
  const down = /\b(quieter|softer|down|lower|reduce|decrease|too loud|duck|cut)\b/.test(c);
  let db, m;
  if ((m = c.match(/(-?\d+(?:\.\d+)?)\s*(db|decibels?)/))) db = Math.abs(+m[1]);
  else if ((m = c.match(/(to|by)?\s*(\d+(?:\.\d+)?)\s*(%|percent)/))) {
    const v = +m[2] / 100;
    if (m[1] === 'to') { db = D.gainToDb(Math.max(0.01, v)); return O.gainDb(...defaultRange(c, times), db); }
    db = Math.abs(D.gainToDb(down ? Math.max(0.01, 1 - v) : 1 + v));
  } else if (/\bhalf as loud\b/.test(c)) db = 6;
  else if (/\btwice as loud\b/.test(c)) db = 6;
  else if (/\b(a little|a bit|slightly|a touch|a tad)\b/.test(c)) db = 2;
  else if (/\b(a lot|way|much|really|super|very)\b/.test(c)) db = 6;
  else db = 3;
  const [a, b] = defaultRange(c, times);
  return O.gainDb(a, b, down ? -db : db);
});
I('split', c => /^split\b/.test(c), async (c) => {
  const p = AI.point(c) ?? P.playhead;
  return O.split(p);
});
I('polish', c => POLISH_RE.test(c), async (c, ctx) => {
  if (ctx.polished) return { msg: 'Already polished', nochange: true };
  ctx.polished = true;
  return O.polish(ctx.didLength ? { noFade: true, keepLength: true } : {});
});

// ---------- Clause splitting ----------
const VERBS = 'cut|trim|shorten|fade|slow|speed|make|add|put|insert|remove|delete|take|mute|bleep|normalize|normalise|boost|lower|raise|turn|change|set|repeat|loop|reverse|export|save|apply|crop|keep|increase|decrease|bump|drop|extend|mix|crossfade|play|detect|find|undo|clean|polish|pitch|transpose|give|double|halve|level|compress|split|end|move|duplicate|stretch|bring|get|throw|use|show|mark|censor|count|include|start|finish|smooth|tidy|then|also';
AI.split = function (s) {
  const parts = s.split(/\s*(?:[,;!?]|\.(?!\d)|\band then\b|\bthen\b|\bafter that\b|\bafterwards\b|\bplus\b|\band finally\b|\bfinally\b|\balso\b|\bnext\b)\s*/);
  const out = [];
  for (const p of parts) {
    for (let q of p.split(new RegExp(`\\s+and\\s+(?=(?:${VERBS})\\b)`))) {
      q = q.replace(/^(and|so|but|now|ok|okay|then|also|lastly|first|firstly|second|secondly)\s+/, '').replace(/^(and|so|then)\s+/, '').trim();
      if (q && q.length > 1) out.push(q);
    }
  }
  return out;
};

// ---------- Run ----------
AI.parse = function (prompt) {
  const norm = AI.normalize(prompt);
  return AI.split(norm).map(c => ({ clause: c, intent: (intents.find(it => { try { return it.test(c); } catch (e) { return false; } }) || {}).name || null }));
};
AI.run = async function (prompt, ui) {
  const norm = AI.normalize(prompt);
  const clauses = AI.split(norm);
  const ctx = { ui, after: [], polished: false, wantsPolish: false };
  if (AI.usesBeats(norm) && P.hasAudio()) { try { await O.ensureBeats(); } catch (e) { /* ignore */ } }
  // "cut to 2:25 and make it sound good": polish runs once at the end
  const steps = [];
  let changed = false;
  if (!clauses.length) return { steps: [{ ok: false, text: 'Tell me what you’d like to do with the song.' }], changed };
  for (const c of clauses) {
    const it = intents.find(x => { try { return x.test(c); } catch (e) { return false; } });
    if (!it) { steps.push({ ok: false, text: `I didn’t understand “${c}”.`, unknown: true }); continue; }
    const needsAudio = !['help', 'undo', 'redo'].includes(it.name);
    if (needsAudio && !P.hasAudio()) { steps.push({ ok: false, text: 'Open a song first (drag one in or click Open), then ask me again.' }); break; }
    try {
      ui.progress && ui.progress(`${labelFor(it.name)}…`);
      const r = await it.run(c, ctx);
      const res = typeof r === 'string' ? { msg: r } : r;
      if (res.help) { steps.push({ ok: true, help: true, text: '' }); continue; }
      steps.push({ ok: true, text: res.msg, intent: it.name });
      if (!res.nochange) changed = true;
    } catch (e) {
      console.error(e);
      steps.push({ ok: false, text: e.message || String(e), intent: it.name });
    }
  }
  for (const f of ctx.after) { try { await f(); } catch (e) { console.error(e); } }
  return { steps, changed };
};
function labelFor(n) {
  return ({ length: 'Finding the best musical cut points', fade: 'Fading', tempo: 'Changing tempo', pitch: 'Changing key', volume: 'Adjusting volume', polish: 'Polishing',
    countin: 'Adding count-in', sfx: 'Adding sound effect', vocals: 'Reducing vocals', mix: 'Building mix', ramp: 'Ramping speed', effect: 'Applying effect', 'bpm?': 'Detecting tempo' })[n] || 'Working';
}
AI.examples = [
  'Cut to 2:25 and make it sound good',
  'Cut to 2:15, fade out the last 4 seconds, and slow the middle to 90%',
  'Add a 5 6 7 8 count-in',
  'Slow it down 10% for practice',
  'Fade in over 3 seconds',
  'Add a whoosh at 1:05',
  'Remove 1:10 to 1:25',
  'Bleep 0:42.5 to 0:43.1',
  'Repeat 0:30 to 0:45 twice',
  'Raise the key 2 semitones',
  'Make it sound better on small speakers',
  'Mix all the songs together with 4 second crossfades and match the tempo',
  'Add 2 seconds of silence at the start',
  'What’s the BPM?',
  'Make it louder by 3 dB',
  'Add a record scratch at the cuts',
  'Export as MP3'
];
window.AI = AI;
})();
