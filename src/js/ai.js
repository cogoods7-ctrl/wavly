/* Wavly — the assistant. Understands plain-English requests on this computer, with no internet.
   How it works: tidy the wording → fix typos → find times, sections and limits → split into steps →
   work out each step → do it, or ask a short question when something important is missing. */
(function () {
'use strict';
const P = window.Project, O = window.Ops, D = window.DSP;
const AI = {};
const fmt = O.fmt;
const COMMON = window.COMMON_WORDS || new Set();

// ---------- 1. Tidy the wording ----------
const SMALL = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const VOCAB = ('fade fades faded fading shorten shorter longer lengthen extend trim remove delete louder quieter softer volume chorus verse bridge intro outro ending beginning middle section vocals vocal singing lyrics instrumental karaoke ' +
  'tempo speed slower faster slow pitch higher lower semitone semitones whoosh boom scratch record rewind thunder applause heartbeat explosion silence pause bleep censor mute repeat loop reverse backwards export download project ' +
  'seconds second minutes minute counts count beats measure gradually practice rehearse crossfade blend combine together medley normalize loudness reverb echo bass treble muffled brighter abrupt smooth smoother professional original undo redo ' +
  'marker selection highlighted everything instead different another competition recital speakers underwater radio before after between whole entire half percent music song version').split(' ');
const FIX = { teh: 'the', adn: 'and', ot: 'to', fo: 'of', cutt: 'cut', cuts: 'cuts', fad: 'fade', vol: 'volume', begining: 'beginning', beggining: 'beginning', mintues: 'minutes', mintue: 'minute', secounds: 'seconds', volum: 'volume', chours: 'chorus', corus: 'chorus', wooosh: 'whoosh', woosh: 'whoosh', swoosh: 'whoosh', plz: 'please', pls: 'please', u: 'you', ur: 'your', thru: 'through', til: 'until', till: 'until', b4: 'before', w: 'with', 'w/': 'with', tmrw: 'tomorrow', alittle: 'a little', alot: 'a lot', abit: 'a bit', faide: 'fade', lyrcis: 'lyrics', lound: 'loud', quite: 'quite', luder: 'louder' };
const CONTR = { dont: "don't", doesnt: "doesn't", didnt: "didn't", cant: "can't", wont: "won't", isnt: "isn't", whats: "what's", wheres: "where's", hows: "how's", im: "i'm", ive: "i've", id: "i'd", thats: "that's", theres: "there's", lets: "let's", its: "it's", heres: "here's" };
function dist(a, b) { // edit distance with swapped letters
  const m = a.length, n = b.length; if (Math.abs(m - n) > 2) return 9;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[m][n];
}
function spell(w) {
  if (FIX[w]) return FIX[w]; if (CONTR[w]) return CONTR[w];
  if (w.length < 4 || !/^[a-z]+$/.test(w) || COMMON.has(w) || VOCAB.includes(w) || SMALL[w] != null || TENS[w] != null) return w;
  if (w.endsWith('s') && (COMMON.has(w.slice(0, -1)) || VOCAB.includes(w.slice(0, -1)))) return w;
  if (/(ed|ing|er|ly)$/.test(w) && [w.replace(/(ed|ing|er|ly)$/, ''), w.replace(/(ed|ing|er)$/, 'e'), w.replace(/(.)\1(ed|ing|er)$/, '$1')].some(x => COMMON.has(x) || VOCAB.includes(x))) return w;
  let best = w, bd = w.length >= 7 ? 2.5 : 1.5;
  for (const v of VOCAB) { const x = dist(w, v) + (v[0] === w[0] ? 0 : 0.6); if (x < bd) { bd = x; best = v; } }
  return best;
}
AI.normalize = function (raw) {
  let s = ' ' + String(raw).toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\u00a0/g, ' ') + ' ';
  s = s.replace(/(\d)\s*%/g, '$1%').replace(/(\d)\s*(?:percent|per cent|pct)\b/g, '$1%');
  s = s.replace(/(\d)[;'](\d\d)\b/g, '$1:$2').replace(/"/g, ' " ');
  s = s.replace(/[a-z][a-z']*\/?/g, w => spell(w));
  s = s.replace(/\b(\w+) percent\b/g, (m, a) => (SMALL[a] ?? TENS[a]) != null ? (SMALL[a] ?? TENS[a]) + '%' : m);
  // "5, 6, 7, 8" in any spelling becomes one word
  s = s.replace(/\b(?:1|one)\W+(?:2|two)\W+(?:3|three)\W+(?:4|four)\W+(?:5|five)\W+(?:6|six)\W+(?:7|seven)\W+(?:8|eight)\b|\b12345678\b/g, ' fullcountin ');
  s = s.replace(/\b(?:5|five)\W*(?:6|six)\W*(?:7|seven)\W*(?:8|eight)\b/g, ' countin ');
  s = s.replace(/\b(?:count|lead)[- ]?(?:ins?|offs?)\b|\bcount(?:ing)? (?:it|us|them|me|the (?:kids|dancers|girls|class)|everyone) in\b|\bcountdown\b/g, ' countin ');
  s = s.replace(/\bjust (?=(?:give me|use|want|need|keep|the) )/g, 'only ').replace(/\bi only\b/g, 'only');
  // polite wrapping
  s = s.replace(/\b(?:please|kindly|for me|if you can|if possible|if you could|thanks in advance|real quick|go ahead and|i was wondering if|would it be possible to|is it possible to|is there (?:a|any) way to|do you think you can|are you able to|try to|help me)\b/g, ' ');
  s = s.replace(/(?<!what |all |things |else |how |where )\b(?:can|could|would|will) (?:you|we|u)\b|\b(?:i'd|i would|we'd) (?:like|love|want|prefer)(?: (?:you|it|for you))?(?: to)?\b|\b(?:i|we) (?:want|need)(?: you)? to\b|\b(?:i|we) (?:want|need)\b(?= (?:it|this|the|a|you|more|less|another|two|\d))|\blet's\b|\b(?:hey|ok|okay|alright|um|uh|so|well|yo) (?=\w)|\bwavly\b|\bjust\b|\bactually\b(?= (?:cut|make|fade|add|remove|slow|speed|take))/g, ' ');
  s = s.replace(/\b(first|last|final|opening) (minute|second|beat|measure)\b/g, '$1 1 $2');
  // spoken numbers and times
  s = s.replace(/\b(twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)[\s-](one|two|three|four|five|six|seven|eight|nine)\b/g, (m, a, b) => String(TENS[a] + SMALL[b]));
  s = s.replace(/\b(twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)\b/g, m => String(TENS[m]));
  s = s.replace(/\b(this|that|another|which|different|other|the|last|new|good|better) one\b/g, '$1 0ne');
  s = s.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/g, m => String(SMALL[m])).replace(/0ne/g, 'one');
  s = s.replace(/\b(\d) (?:oh|o) (\d)\b/g, '$1:0$2');
  s = s.replace(/\b(?:a|1) minute and a half\b|\b1 and a half minutes?\b|\b1\.5 minutes?\b/g, '1:30').replace(/\b(\d) (?:and a half|1\/2) minutes?\b|\b(\d) minutes? and a half\b/g, (m, a, b) => `${a || b}:30`).replace(/\b(\d+)\.5 min(?:ute)?s?\b/g, '$1:30');
  s = s.replace(/\bhalf a minute\b/g, '30 seconds').replace(/\bhalf a second\b/g, '0.5 seconds').replace(/\b(\d+) and a half (seconds?|semitones?|counts?)\b/g, '$1.5 $2');
  s = s.replace(/\ba couple(?: of)?\b/g, '2').replace(/\ba few\b/g, '3').replace(/\ban? (second|minute|half[- ]?step|semitone|whole[- ]?step|octave|bar|measure|beat)\b/g, '1 $1');
  s = s.replace(/\b(\d+)\s*(?:minutes?|mins?|m)\s*(?:and\s*|,\s*)?(\d{1,2})(?:\s*(?:seconds?|secs?|s)\b|(?=\s|$|[.,!?]))/g, (m, a, b) => `${a}:${b.padStart(2, '0')}`);
  s = s.replace(/\b(\d+)\s*(?:seconds?|secs?|s)\b/g, '$1 seconds').replace(/\b(\d+)\s*(?:minutes?|mins?)\b/g, '$1 minutes');
  s = s.replace(/\b([1-9])[. ]([0-5]\d)\b(?!\s*(?:%|seconds|minutes|bpm|beats|counts|x\b|semitones|db|kbps|songs|times))/g, '$1:$2');
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*(to|-|and|through|until)\s*(\d+(?:\.\d+)?) seconds\b/g, '$1 seconds $2 $3 seconds');
  s = s.replace(/\b(?:an?|1|one)?\s*(full|whole|entire)?\s*8[- ]?counts?\b(?! (?:of|with) )/g, (m, f, i, all) => /\d\s*$/.test(all.slice(0, i)) ? m : f ? ' full 8 beats ' : ' 8 beats ').replace(/\b(\d+)\s+8[- ]?counts?\b/g, (m, n) => `${n * 8} beats`).replace(/\b(\d+)\s*(?:sets? of 8|8s|eights)\b/g, (m, n) => `${n * 8} beats`);
  s = s.replace(/\b(\d+(?:\.\d+)?) (?:counts?)\b/g, '$1 beats').replace(/\b(\d+(?:\.\d+)?) (?:bars?|measures?)\b/g, (m, n) => `${n * 4} beats`);
  return s.replace(/\s+/g, ' ').trim();
};

// ---------- 2. Times, sections, limits ----------
const TIME = [
  [/\b(\d{1,2}):(\d{1,2}(?:\.\d+)?)\b/g, m => ({ t: +m[1] * 60 + +m[2], k: 'clock' })],
  [/\b(\d+(?:\.\d+)?) minutes\b/g, m => ({ t: +m[1] * 60, k: 'dur' })],
  [/\b(\d+(?:\.\d+)?) seconds\b/g, m => ({ t: +m[1], k: 'dur' })],
  [/\b(\d+)\s*(?:ms|milliseconds)\b/g, m => ({ t: +m[1] / 1000, k: 'dur' })],
  [/\b(\d+(?:\.\d+)?) beats?\b/g, m => ({ t: +m[1] * O.period(), k: 'beats' })]
];
const ORD = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, last: -1, final: -1, other: 2, next: 2 };
const KIND = { chorus: 'chorus', choruses: 'chorus', hook: 'chorus', refrain: 'chorus', drop: 'chorus', verse: 'verse', verses: 'verse', bridge: 'bridge', breakdown: 'bridge', intro: 'intro', introduction: 'intro', outro: 'ending' };
function mark(text) { // swap times for T0, T1… and sections for S0, S1…
  const times = [], secs = []; let s = text;
  const found = [];
  for (const [re, f] of TIME) s = s.replace(re, (...m) => { found.push(f(m)); return ` \u0001${found.length - 1}\u0002 `; });
  s = s.replace(/\u0001(\d+)\u0002/g, (m, i) => { times.push(found[+i]); return `T${times.length - 1}`; });
  // names the user gave to parts or markers
  for (const x of [...P.S.sections.filter(x => x.name), ...P.S.markers.map(m => ({ ...m, a: m.t, b: m.t, mk: true }))]) {
    const n = (x.name || '').toLowerCase().trim(); if (n.length < 3 || /^marker \d+$/.test(n) && !s.includes(n)) continue;
    const i = s.indexOf(n); if (i >= 0 && !/\b(called|named|as)\s*"?\s*$/.test(s.slice(0, i))) { secs.push({ named: x, i }); s = s.slice(0, i) + `S${secs.length - 1}` + s.slice(i + n.length); }
  }
  s = s.replace(/\b(?:(first|1st|second|2nd|third|3rd|fourth|4th|last|final|other|next) )?(chorus|choruses|hook|refrain|drop|verse|verses|bridge|breakdown|intro|introduction|outro)\b(?: (?:number |#)?([1-6])\b(?!:| times| x\b| more| beats| seconds|%))?/g, (m, o, k, n, i, all) => {
    if (k === 'drop' && !/\b(the|a|before|after|at|last|first|second) $/.test(all.slice(Math.max(0, i - 8), i)) && !o) return m;
    secs.push({ type: KIND[k], n: n ? +n : o ? ORD[o] : 0, plural: /s$/.test(k) && k !== 'chorus' || /\b(every|each|all(?: the| of the)?|both(?: the)?) $/.test(all.slice(0, i)) }); return `S${secs.length - 1}`;
  });
  return { s: s.replace(/\s+/g, ' ').trim(), times, secs };
}
function resolve(x) { // section mention -> list of sections, best guess first
  if (x.named) return [x.named];
  const all = P.S.sections.filter(s => s.type === x.type);
  if (!all.length) {
    if (x.type === 'intro') return [{ type: 'intro', a: 0, b: introLen(), guess: true }];
    if (x.type === 'ending') return [{ type: 'ending', a: P.end() - introLen(), b: P.end(), guess: true }];
    return [];
  }
  if (x.n === -1) return [all[all.length - 1]];
  if (x.n) return all[x.n - 1] ? [all[x.n - 1]] : [];
  return all;
}
function introLen() { const p = O.period() * 16; return Math.min(P.end() / 4, Math.max(5, Math.min(14, p))); }
class Ask extends Error { constructor(q, opts, fill) { super(q); this.ask = true; this.opts = opts || []; this.fill = fill; } }
AI.Ask = Ask;
const NAMES = { chorus: 'a chorus', verse: 'a verse', bridge: 'a bridge', intro: 'an intro', ending: 'an ending' };
function sec(c, i, one) { // one: which to use when several match ('ask','all','first','last')
  const x = c.secs[i], r = resolve(x);
  if (!r.length) {
    const have = [...new Set(P.S.sections.map(s => s.type))];
    throw new Ask(`I couldn’t pick out ${x.n > 1 ? 'that many of those' : NAMES[x.type] || 'that part'} in this song. Where is it? You can type the times, like “1:05 to 1:30”${have.length ? ', or pick a part I did hear:' : '.'}`,
      P.S.sections.slice(0, 7).map(s => ({ label: `${O.secName(s, false)} ${O.range(s.a, s.b)}`, say: c.raw.replace(PLACE_RE, `${fmt(s.a)} to ${fmt(s.b)}`) })), t => c.raw.replace(PLACE_RE, t));
  }
  if (r.length === 1 || x.plural || one === 'all') return x.plural || one === 'all' ? r : [r[0]];
  if (one === 'last') return [r[r.length - 1]];
  if (one === 'ask') throw new Ask(`There ${r.length === 2 ? 'are two of those' : `are ${r.length} of those`}. Which one?`, [...r.map(s => ({ label: `${O.secName(s, false)} ${O.range(s.a, s.b)}`, say: c.raw.replace(PLACE_RE, `${fmt(s.a)} to ${fmt(s.b)}`) }))], t => c.raw.replace(PLACE_RE, t));
  return [r[0]];
}
const PLACE_RE = /\b(?:the |that |this )?(?:(?:first|1st|second|2nd|third|3rd|fourth|4th|last|final|other|next) )?(?:chorus|choruses|hook|refrain|drop|verses?|bridge|breakdown|intro|introduction|outro)\b(?: \d\b(?!:))?/;
const hasSel = () => P.sel.b - P.sel.a > 0.01;

/* Which stretch of the song does this step talk about? Returns {r:[[a,b],…], from} or null */
function range(c, one = 'first') {
  const s = c.s, T = c.times, end = P.end(), t = i => T[i].t; let m;
  if (/\b(whole|entire|full) (song|thing|track|mix|piece|routine|file|music)\b|\ball of (it|the song)\b|\bthe whole \w+\b/.test(s)) return { r: [[0, end]], from: 'whole' };
  if ((m = s.match(/T(\d) ?(?:to|-|until|and|through|thru) (?:about |around |like )?T(\d)/)) || (m = s.match(/between T(\d)[^T]*T(\d)/)) || (m = s.match(/from (?:about )?T(\d)[^T]*(?:to|until) T(\d)/))) return { r: [[Math.min(t(m[1]), t(m[2])), Math.max(t(m[1]), t(m[2]))]], from: 'time' };
  if ((m = s.match(/(?:from|at|starting at) T(\d) for (?:about )?T(\d)/)) || (m = s.match(/T(\d) for T(\d)/))) return { r: [[t(m[1]), t(m[1]) + t(m[2])]], from: 'time' };
  if ((m = s.match(/\b(?:first|opening|beginning|initial) (?:about |like )?T(\d)/)) || (m = s.match(/T(\d) (?:at|of|from|off) (?:of )?(?:the )?(?:very )?(?:beginning|start|front)\b/))) return { r: [[0, t(m[1])]], from: 'edge' };
  if ((m = s.match(/\b(?:last|final|ending|closing) (?:about |like )?T(\d)/)) || (m = s.match(/T(\d) (?:at|of|from|off) (?:of )?(?:the )?(?:very )?end\b/))) return { r: [[Math.max(0, end - t(m[1])), end]], from: 'edge' };
  if ((m = s.match(/T(\d) (?:to|until|through) (?:the )?(?:very )?end\b|\b(?:after|past|from|starting (?:at|from)|following) T(\d)(?: (?:on|onwards?|forward))?|T(\d) (?:on|onwards?)\b/))) { const i = m[1] ?? m[2] ?? m[3]; return { r: [[t(i), end]], from: 'time', after: true }; }
  if ((m = s.match(/\b(?:before|until|up to|up until|beginning to|start to|through) T(\d)/))) return { r: [[0, t(m[1])]], from: 'time', before: true };
  if ((m = s.match(/\b(?:from )?(?:the )?S(\d) (?:to|until|through) (?:the )?S(\d)/))) { const a = sec(c, m[1])[0], b = sec(c, m[2], 'last')[0]; return { r: [[Math.min(a.a, b.a), Math.max(a.b, b.b)]], from: 'section' }; }
  if ((m = s.match(/\bS(\d) (?:to|until|through) (?:the )?end\b/))) return { r: [[sec(c, m[1])[0].a, end]], from: 'section' };
  if ((m = s.match(/\b(?:everything|all|anything|the (?:part|rest|music|stuff)) (?:that's |that is )?(?:after|past) (?:the )?S(\d)/))) return { r: [[sec(c, m[1], 'last')[0].b, end]], from: 'section', after: true };
  if ((m = s.match(/\b(?:everything|all|anything|the (?:part|music|stuff)) (?:that's |that is )?before (?:the )?S(\d)/))) return { r: [[0, sec(c, m[1])[0].a]], from: 'section', before: true };
  if ((m = s.match(/S\d(?:,? (?:and |& )?(?:the |that )?S\d)+/)) && !/\b(before|after|until|between) (the )?S\d/.test(s)) { const l = []; for (const i of m[0].match(/\d/g)) for (const x of sec(c, +i, one)) if (!l.some(z => z[0] === x.a)) l.push([x.a, x.b]); return { r: l.sort((p, q) => p[0] - q[0]), from: 'section' }; }
  if ((m = s.match(/S(\d)/)) && !/\b(before|after|until) (the )?S\d/.test(s)) return { r: sec(c, m[1], one).map(x => [x.a, x.b || end]), from: 'section' };
  if (/\b(this|the|my|that) (selection|selected|highlighted)|\bselected\b|\bhighlighted\b|\bselection\b/.test(s)) { if (!hasSel()) throw new Ask('Nothing is selected right now. Drag across the part you mean on the timeline, then ask again.'); return { r: [[P.sel.a, P.sel.b]], from: 'sel' }; }
  if (/\b(this|that|the same|same) (part|section|bit|piece|spot|area)\b/.test(s)) { if (hasSel()) return { r: [[P.sel.a, P.sel.b]], from: 'sel' }; if (M.range) return { r: [M.range], from: 'memory' }; throw new Ask('Which part do you mean? Drag across it on the timeline, or tell me the times.', [], x => c.raw.replace(/\b(this|that|the same|same) (part|section|bit|piece|spot|area)\b/, x)); }
  if (/\b(first|1st) half\b/.test(s)) return { r: [[0, end / 2]], from: 'edge' };
  if (/\b(second|2nd|last|other) half\b/.test(s)) return { r: [[end / 2, end]], from: 'edge' };
  if (/\bmiddle\b|\bcenter\b/.test(s)) return { r: [[end / 3, end * 2 / 3]], from: 'edge' };
  if (/\b(beginning|start|opening|front)\b/.test(s) && !/\b(at|to|from) the (very )?(start|beginning)\b/.test(s)) { const i = P.S.sections.find(x => x.type === 'intro'); return { r: [[0, i ? Math.min(i.b, 20) : introLen()]], from: 'edge', vague: true }; }
  if (/\b(ending|end|finish)\b/.test(s) && !/\b(at|to|toward|towards|by) the (very )?end\b/.test(s)) { const i = P.S.sections.find(x => x.type === 'ending'); return { r: [[i ? Math.max(i.a, end - 20) : end - introLen(), end]], from: 'edge', vague: true }; }
  return null;
}
function point(c, dflt) {
  const s = c.s, T = c.times, end = P.end(); let m;
  if ((m = s.match(/T(\d) (before|from) (?:the )?(?:very )?end\b/))) return end - T[m[1]].t;
  if ((m = s.match(/T(\d) (before|after|into) (?:the )?(?:start of (?:the )?|end of (?:the )?)?S(\d)/))) { const x = sec(c, m[3])[0]; return m[2] === 'before' ? x.a - T[m[1]].t : m[2] === 'into' ? x.a + T[m[1]].t : (x.b || x.a) + T[m[1]].t; }
  if ((m = s.match(/T(\d) into (?:it|the song|the music)/))) return T[m[1]].t;
  if ((m = s.match(/\b(?:right )?(before|after|at|on|into|when|start of|beginning of|end of|as|during|for|to|where|from)\b(?: the)?(?: start of| beginning of| end of)?(?: the)? S(\d)/))) { const x = sec(c, m[2])[0]; return m[1] === 'after' || /end of (the )?S/.test(s) ? x.b : x.a; }
  if (/\bS\d\b/.test(s)) return sec(c, +s.match(/S(\d)/)[1])[0].a;
  if (/\b(half ?way|middle)\b/.test(s)) return end / 2;
  if (/\b(here|playhead|cursor|where i am|the line)\b/.test(s)) return P.position();
  if ((m = s.match(/\b(?:at|around|about|by|near|on|from|to|@) (?:about |around )?T(\d)/)) && T[m[1]].k !== 'beats') return T[m[1]].t;
  if (/\b(at|to|on|by|near|toward|towards) the (very )?end(ing)?\b|\bafter the (song|music)\b|\bend of the (song|music)\b/.test(s)) return end;
  if (/\b(at|to|on|in|from) the (very )?(start|beginning|top|front)\b|\bbefore (the |it |my )?(song|music|it|dancers|starts)\b|\bup front\b|\bbefore it starts\b/.test(s)) return 0;
  const cl = T.find(x => x.k === 'clock'); if (cl) return cl.t;
  return dflt === undefined ? null : dflt;
}
// how much: 'a little', 'a lot', '10%', '3 db'
function size(s) { return /\b(tiny|teeny|slight(ly)?|hair|smidge|touch|tad|little|bit|barely|subtle|somewhat)\b/.test(s) ? 0.5 : /\b(lot|much|way|really|super|very|huge|big|tons?|heavy|extra|extremely|max|crazy)\b/.test(s) ? 2 : 1; }
const pct = s => { const m = s.match(/(\d+(?:\.\d+)?)%/); return m ? +m[1] / 100 : null; };
function limits(s) { // pull out "but keep the ending", "without changing the key", "don't fade it"
  const L = { keep: [] }; s = s.replace(/\bmake sure (the [\w ]+?) (stays?|is (still )?(in|there)|doesn't get cut)( in)?\b/g, 'keep $1'); const whole = s;
  const eat = (re, f) => { s = s.replace(re, (...m) => { f(m); return ' '; }); };
  eat(/[,]?\s*(?:but |and )?(?:without|not|don't|do not|no|never)(?: (?:any|a|the|do|want(?: it)? to|have it))* (?:fade|fading|fades)(?: (?:it|out|in|away|the \w+))*(?:,? ?(?:just|but|instead))?/g, () => { L.noFade = true; });
  eat(/[,]?\s*(?:but |and |while )?(?:without (?:changing|affecting|messing (?:up |with )?|altering|touching|making)|don't (?:change|mess (?:up|with)|touch)|(?:but )?(?:keep(?:ing)?|leave|same)) (?:the )?(?:same )?(?:pitch|key|sound|voices?|it sound(?:ing)?)(?: (?:the )?(?:same|alone|normal|weird|lower|deeper|higher|deep|funny|high))*/g, () => { L.keepKey = true; });
  eat(/[,]?\s*(?:but |and |while )?(?:without (?:changing|affecting|altering)|don't change|(?:but )?(?:keep(?:ing)?|same)) (?:the )?(?:same )?(?:speed|tempo|length)(?: (?:the )?same)?/g, () => { L.keepSpeed = true; });
  eat(/[,]?\s*(?:but |and |while )?(?:(?:keep(?:ing)?|leave|leaving|save|saving)|(?:without|not) (?:cutting|touching|losing|changing|removing|messing up)|don't (?:cut|touch|lose|remove|change|take out|mess up)|make sure (?:you |to |it )?(?:keeps?|leaves?|has|still has)?) (?:in )?(?:the )?(?:whole |entire |real |original |actual |full |very )?(end|ending|beginning|start|first \d+ seconds|last \d+ seconds|(?:(?:first|second|third|last|final|1st|2nd) )?(?:chorus|choruses|verse|bridge|intro|outro|hook)|\d+:\d+ (?:to|-) \d+:\d+)(?: (?:in|alone|there|intact|the same|as is|out of it|stays?|is (?:still )?(?:in )?there))*/g, m => { L.keep.push(m[1]); });
  if (L.keep.length && !/\d|\b(cut|trim|shorten|make|remove|delete|take|half|get|fit|edit|fade|slow|speed)\b/.test(s)) { L.keep = []; s = whole; } // “keep only the chorus” is the request itself
  return { s: s.replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, ''), L };
}
function keepRanges(L) {
  const end = P.end(), out = [];
  for (const k of L.keep) {
    const c = mark(k);
    if (/^(end|ending|outro)$/.test(k)) out.push([end - Math.min(12, end * 0.08), end]);
    else if (/^(beginning|start)$/.test(k)) out.push([0, introLen()]);
    else { let r = null; try { r = range({ ...c, raw: k }, 'first'); } catch (e) { /* unknown part */ } if (r) out.push(...r.r); }
  }
  return out;
}

// ---------- 3. Split into steps ----------
const VERB = 'cut|trim|shorten|fade|slow|speed|make|add|put|insert|remove|delete|take|mute|bleep|normalize|boost|lower|raise|turn|change|set|repeat|loop|reverse|export|save|apply|crop|keep|increase|decrease|bump|drop|extend|mix|blend|combine|crossfade|play|undo|clean|polish|transpose|give|double|compress|split|end|start|move|stretch|bring|get|throw|show|mark|censor|smooth|tidy|find|have|let|match|download|skip|chop|stop|fix|pitch|even|begin|silence|join|merge|echo|leave|use|include|tell';
// "the verse and the ending" is one list of parts, not two requests
function joinPlaces(s) {
  const W = '(?:the |that )?(?:(?:first|second|third|fourth|last|final|1st|2nd|3rd|4th) )?(?:chorus|choruses|hook|verses?|bridge|breakdown|intro|introduction|outro|ending|beginning)(?: \\d\\b(?!:))?', re = new RegExp(`\\b${W}(?:(?:, (?:and )?| and | & )${W}\\b)+`, 'g');
  s = s.replace(re, m => /\bfade/.test(s) && /ending|beginning/.test(m) ? m.replace(/ and /g, ' \u0003 ') : m.replace(/, (and )?| and /g, ' & ').replace(/ending/g, 'outro').replace(/beginning/g, 'intro'));
  return s.replace(/\u0003/g, 'and');
}
AI.split = function (s) {
  s = s.replace(/(\d):(\d\d)\.(?=\s|$)/g, '$1:$2 ,');
  s = joinPlaces(s);
  s = s.replace(/(\w) (get rid of it|remove it|take it (?:out|off)|delete it|fix it)$/, (m, a, b) => /\b(and|then|to|please|,)$/.test(s.slice(0, s.length - b.length - 1)) ? m : `${a}, ${b}`).replace(/\blong (pause|gap|silence)\b/g, '$1');
  const parts = s.split(/\s*(?:[,;!?\n]+|\.(?!\d)|\band then\b|\bthen\b|\bafter that\b(?! \w)|\bafterwards?\b(?!s)|\bplus\b(?! \d)|\b(?:and )?finally\b|\balso\b|\band also\b|\bas well as\b)\s*/);
  const out = [];
  for (const p0 of parts) for (const p of p0.split(/(?<=:\d\d|good|better|louder|quieter|beginning|start|intro|chorus|verse|bridge)\s+(?=fade (?:it )?(?:in|out)\b)/)) for (const q of p.split(new RegExp(`\\s+(?:and|but)\\s+(?=(?:${VERB}|countin|fullcountin|more|less|it|the|an?|some|faster|slower|louder|quieter|higher|lower|shorter|longer|softer|deeper|brighter)\\b)|\\s+(?=(?:make it sound|export (?:it|as|to)|save it as|add (?:a|an|some)|(?:and )?make it (?:louder|quieter|faster|slower|sound))\\b)|(?<!^(?:end|start|begin|finish|open)(?: it| the song)?)\\s+with (?=(?:more|less|extra|some|a (?:fade|countin|reverb|echo|boom|whoosh)|fullcountin|countin|reverb|echo|fades)\\b)`))) {
    const x = q.replace(/^(?:(?:and|so|but|now|ok|okay|then|also|first|firstly|second|secondly|lastly|with|yes|yeah|oh)\s+)+/, '').trim();
    if (x.length > 1 || /^\d$/.test(x)) out.push(x);
  }
  return out;
};

// ---------- 4. Work out what each step means ----------
const SOUND = [['whoosh', /\b(whoosh(es)?|swish|swoop)\b/], ['riser', /\b(risers?|uplifter)\b|\bbuild[- ]?up (sound|effect)\b/], ['downlifter', /\b(downlifter|falling sound|power ?down)\b/], ['boom', /\b(booms?|bass drop|sub drop|thud|explosions?|cannon)\b/], ['impact', /\b(impacts?|slam|crash|punch sound|(big |hard |orchestra(l)? )hit)\b/],
  ['scratch', /\b(record |dj |vinyl )?scratch(es)?\b/], ['rewind', /\b(rewind|tape stop)\b/], ['clap', /\bclaps?\b/], ['snap', /\bsnaps?\b/], ['swell', /\b(cymbals?|swell)\b/], ['airhorn', /\b(air ?horns?|horn)\b/], ['ding', /\b(dings?|bells?|chimes?)\b/], ['laser', /\b(lasers?|zap)\b/], ['click', /\b(woodblock|tick sound)\b/],
  ['thunder', /\b(thunder|lightning|storm)\b/], ['glass', /\b(glass|shatter(ing)?)\b/], ['heartbeat', /\bheart ?beats?\b/], ['applause', /\b(applause|cheer(s|ing)?|crowd|clapping|audience)\b/], ['drumroll', /\bdrum ?rolls?\b/]];
const soundIn = s => (SOUND.find(([, re]) => re.test(s)) || [])[0];
const TONE = [['less bass', /\b(less|reduce|cut|lower|turn down|too much|not so much|take (down|out)( some)?( of)?) (the )?(bass|low end)\b|\bbass (is )?(down|too (loud|much|heavy|strong))\b|\bboomy\b|\bboom$/], ['bass boost', /\b(bass|low end|thump|sub)\b/],
  ['harder beat', /\b(beat|drums?|kick) (hit|hits|stronger|harder|louder|stand out|pop)\b|\b(stronger|harder|heavier|louder|bigger|more) (beat|drums?|kick)\b|\bhit(s)? harder\b|\b(can't|cannot|hard to|barely|can barely) (hear|feel|find) the beat\b/],
  ['clear the mud', /\bmudd?y\b|\b(in|through|inside) a (tunnel|can|box|bathroom|cave|barrel)\b|\bhollow\b|\bboxy\b/], ['underwater', /\bunder ?water\b/], ['brighter', /\b(sounds?|is|it's|seems)( \w+)? (muffled|dull|dark|flat|dead)\b(?! (space|air))|\b(bright(er)?|crisp(er)?|sparkle|treble|highs|clearer|clarity|more clear)\b(?!.*\b(words|lyrics|vocals?|voice|singing|singer)\b)/], ['muffled', /\b(muffled?|far away|next room|distant|other room)\b/],
  ['telephone', /\b(telephone|phone call|on (the|a) phone|walkie)\b/], ['radio', /\b(radio|old time|old timey|vintage|gramophone|vinyl)\b/], ['softer highs', /\b(harsh|tinny|screechy|shrill|piercing|sharp|hurts?)\b/], ['warmer', /\bwarm(er|th)?\b/],
  ['vocal clarity', /\b(words|lyrics|vocals?|voice|singing|singer)\b/], ['small speakers', /\b(small|tiny|little|phone|laptop|bluetooth|portable|cheap|studio|my|bad|old) speakers?\b|\bboombox\b/], ['big room', /\b(big (room|speakers|space|venue)|gym|auditorium|stage|theat(er|re)|arena|competition (hall|speakers))\b/], ['remove rumble', /\b(rumble|hum|humming|buzz)\b/]];
const toneIn = s => (TONE.find(([, re]) => re.test(s)) || [])[0];
const REMOVE = /\b(nix|axe|yank|toss|dump|remove|delete|cut|take|get rid of|chop|drop|skip|lose|eliminate|erase|omit|ditch|kill|strip|snip|without|clear|leave out|cut out|trim|edit out|scrap|pull)\b/;
const ADD = /\b(add|put|insert|drop|throw|place|give|stick|include|use|play|have|want|need|do|start with|say|make|get|leave|with)\b/;
const VOICE = /\b(vocals?|voices?|singing|singer|lyrics|words|rapping|rapper|acapella)\b/;
const COMPLAIN_END = /\b(how|way|where) (it|the song|this) (ends?|finishes|stops)\b|\b(end|ends|ending|stops|finish|cuts off|cut off|cuts out)\b.*\b(abrupt(ly)?|sudden(ly)?|harsh|awkward|weird|bad|too fast|choppy|jarring|rough|better|cleaner?|nicer|stronger|properly|smooth(er|ly)?|naturally|out of nowhere|good|strong|real|big|clean)\b|\b(abrupt|sudden|harsh|awkward|weird|bad|better|cleaner?|nicer|stronger|smooth(er)?|real|proper|good|big|strong|clean) (end|ending|finish)\b|\bbutton\b/;
const FAST = /\b(faster|quicker|speed(s|ing)?(?: \w+){0,3} up|sped up|too slow|speed up|pick up the pace|up ?beat|double time|more energy|drags?|dragging)\b|\b(increase|raise|bump up|up) (the )?(speed|tempo|bpm)\b/;
const SLOW = /\b(slow(er|ed|s|ing)?|too fast|half time|calm it down)\b|\b(decrease|lower|reduce|drop|bring down) (the )?(speed|tempo|bpm)\b/;
const LOUD = /\b(louder|crank|blast|too (quiet|soft|low)|amplify|can't hear (it|this|the (song|music))|boost)\b|\bturn(?: \w+){0,4} up\b|\b(raise|increase|up|bump up|bump|more|higher)(?: \w+){0,2} (volume|level|sound)\b|\bvolume(?: \w+){0,2} (up|higher)\b|\bbring(?: \w+){0,3} up\b/;
const QUIET = /\b(quieter|softer|too loud|quiet|soften|hush|less loud)\b|\bturn(?: \w+){0,4} down\b|\b(lower|decrease|reduce|drop|less|bring down)(?: \w+){0,2} (volume|level|sound)\b|\bvolume(?: \w+){0,2} (down|lower)\b|\bbring(?: \w+){0,3} down\b|\b(lower|duck|dip) the (music|song|S\d)\b/;

/* Order matters: most specific meaning first */
const RULES = [
  ['play', c => /^(start|begin|play|go)( it| the song| playing)? (from |at )?(the )?(top|very beginning)$|^start (it |the song |playing )?from the (start|beginning)$/.test(c.s)],
  ['pitch', c => /\btoo (low|high)\b/.test(c.s) && /\b(for (her|him|me|us|them)|sing|voice|key|notes?)\b/.test(c.s) && !/\bvolume\b/.test(c.s)],
  ['chat', c => /^(?:it's |this is |that is |oh |wow |yay |ok |okay |alright )*(hi|hello|hey|yo|good (morning|evening|afternoon)|thanks?|thank you|thx|ty|cool|great|awesome|perfect|nice|love it|amazing|yay|wow|good job|well done|you're the best|merry christmas|that (sounds|is|was) (great|good|perfect|awesome|amazing|better|nice|so good)|that's (great|good|perfect|awesome|amazing|better|nice|it)|looks good|sounds (good|great|perfect)|i (like|love) (it|that|this)|much better|yes|yeah|yep|ok|okay|sure)( (so much|very much|a lot|there|again|you|wavly|job|work|now|thanks|thank you|much))*$/.test(c.s)],
  ['orig', c => /\b(original (song|version|one|file)|start (over|again|fresh) (from|with)|from scratch|undo (everything|all|it all)|reset|back to (the )?(original|how it was|normal|beginning version)|how it was|revert (everything|all))\b/.test(c.s) && !/\boriginal ending\b/.test(c.s)],
  ['startover', c => /^start (over|again)$/.test(c.s)],
  ['recut', c => /\b(another|different|other|new|better|next|second) (cut|version|option|way|edit|one|place|spot)\b|\b(cut|edit|transition|join|splice|skip|jump) (is|sounds?|feels?|was)( \w+)? (bad|weird|off|choppy|awkward|rough|noticeable|obvious|wrong|abrupt|terrible|jarring|not good|funny|strange)|\bcut (it )?(somewhere|some where) else\b|\bi (can|could) (hear|tell) (the|where|it) (cut|was cut|skips?|you cut)\b|\bdon't like (the|that|this|how) (\w+ )?(cut|edit|transition)\b|\bdon't like (where|how|what) (you|it|that) (cut|skips?|jumps?)|\btry (again|another|a different|something else)\b|\bit (skips|jumps|sounds choppy)\b/.test(c.s) && (O.fit || /\btry again|another|different|don't like/.test(c.s))],
  ['undo', c => /^(undo|go back|revert|take (that|it) back|never ?mind|cancel( that| it)?|put (it|that) back|no$|nope$|wait$|oops|reverse that|change it back|bring (it|that) back)\b|\bi (don't|didn't|do not) (like|want|love) (that|it|this|what you did|the last)(?! (part|section|word|bit|whoosh|ends?))|\b(what|the thing) you (just )?did\b|\b(remove|delete|cancel|reverse|take back|get rid of) (the |that |my )?(last|previous) (change|edit|thing|step|one)\b|\bgo back (1|one|a step)\b|^(hmm|ugh|no|nope)[ ,]+(that|not|go back|it)|^(that|this|it)('s| is| was| sounds)?( \w+)? (bad|wrong|worse|terrible|awful|horrible|not (right|good|it|what i (wanted|asked|meant)))\b|^not what i|\bmade it worse\b|\bget rid of that (last )?(change|edit)|\bundo\b|\b(better|liked it) (the way it was )?before\b|\bthe way it was\b/.test(c.s)],
  ['redo', c => /^(redo|do it again after all|put (the change|it) back in)\b/.test(c.s)],
  ['export', c => /\b(get|put|have|play|send|move) (this|it|the (song|file|music)) (on|to|onto|over to) (my |a |the |his |her )?(\w+ )?(phone|computer|laptop|ipad|tablet|usb|cd|email|desktop)\b/.test(c.s)],
  ['howto', c => /^(how (do|can|would|should) (i|you|we)|how to|where (do|can) i|where's the button|can i|what does|what is (a|the) (?!bpm|tempo|length|speed)|show me how|teach me)\b/.test(c.s)],
  ['help', c => /^(help|what (can|do|all can) (you|i|it|this)|examples?|commands?|what are my options|i need help|i'm (lost|confused|stuck)|what now)\b/.test(c.s)],
  ['sections', c => /^(so |and |wait )?(where|when|which|what)\b.*\bS\d|\b(what|show|list|tell me|find|where)\b.*\b(parts|sections|structure|layout|choruses)\b/.test(c.s) || /^(find|show me) (the )?S\d$/.test(c.s)],
  ['bpm', c => /\b(how many|what|what's|how fast|tell me|find|detect|get|show|check)\b.*\b(bpm|tempo|beats per minute|speed|fast)\b/.test(c.s) && !/\b(up to|down to|to \d|change|set|match|slow|make|find the S)\b/.test(c.s) || /^(bpm|tempo)$|^how fast\b|^(is|are) (this|it|that|these)\b.*\b(bpm|tempo)\b/.test(c.s)],
  ['lengthq', c => /\bhow (long|many (minutes|seconds))\b|\bwhat('s| is) the (length|duration|time|run ?time|total( time| length)?)\b|^(length|duration)$/.test(c.s)],
  ['loopoff', c => /\b(stop|end|turn off|no more|quit|cancel) (the )?(loop(ing)?|repeating)\b|\bloop off\b/.test(c.s)],
  ['stop', c => /^(stop|pause|quit|shush|shut up|silence)( playing| playback| it| the (music|song)| now)?$/.test(c.s)],
  ['save', c => /\bsave\b.*\b(project|work|progress|this|it)\b(?!.* (as|to) )|^save$/.test(c.s) && !/\b(mp3|wav|file|song)\b/.test(c.s)],
  ['export', c => /\b(export|download|bounce|mp3|wav|burn|email|(finished|final) (file|song|version|track))\b|\bsave (it|this|the (song|file|music)|a copy)\b|\b(send|put) (it|this|the song) (to|on) (my|a|the) (computer|phone|desktop|usb|drive|cd|email|ipad)\b/.test(c.s)],
  ['countscale', c => /\bcount(s|ing)?\b.*\b(twice|double|half|too fast|too slow|half time|double time)\b/.test(c.s) && !/countin/.test(c.s)],
  ['waltz', c => /\b(waltz|count(ed|s|ing)? in (3|6|8|threes|sixes|eights)|(3|6)[- ]?count|3\/4|6\/8)\b/.test(c.s) && !/\b(add|play|find)\b/.test(c.s)],
  ['countone', c => /\b(count|the|beat) ?(1|one) (is|starts|should|lands|goes|begins)\b|\bset (the )?(count )?(1|one) (at|to|here)|\b(counts?|8s) (are|is) (off|wrong)\b|\bstart (the )?counts? (at|from)\b/.test(c.s) && !/countin/.test(c.s)],
  ['counts', c => /\b(show|turn on|display|see|hide|turn off)\b.*\b(counts?|beats?|grid|numbers|8s|8 beats)\b/.test(c.raw) && !/countin/.test(c.s)],
  ['countin', c => /countin\b/.test(c.s) && !REMOVE.test(c.s) && !(LOUD.test(c.s) || QUIET.test(c.s)) || /\bT\d (S\d|before the music)\b.*\b(claps?|clicks?|voice|counts?)\b|\bclaps? (them|us|it) in\b|\bcount before (it|the)\b/.test(c.s) || /\b(add|give|need|put|have|do)\b.*\b(8|6|4) beats before\b/.test(c.raw) && !/\b(silence|nothing|quiet|space|gap|pause|rest)\b/.test(c.s) || /\b(clicks?|counts?|claps?|metronome)\b.*\bbefore (the |it )?(music|song|starts)\b/.test(c.s)],
  ['setsec', c => /\b(this|that|it|here|selection)( part| section)?('s| is) (the |a |my )?(S\d|"?\w+ part)|\bS(\d) (is|goes|runs|starts)( \w+)? (at |from )?T\d|\bcall this (part )?/.test(c.s) && !/\btoo\b|\bword\b/.test(c.s)],
  ['marker', c => /\b(marker|bookmark|flag)\b/.test(c.s) || /^(mark|label) (T\d|this|here|the)\b/.test(c.s)],
  ['fxedit', c => { const k = soundIn(c.s), any = /\b(sound effects?|effects?|sfx)\b/.test(c.s) && O.findFx().length; return !!((k && O.findFx(k).length || any) && ((REMOVE.test(c.s) || /\b(don't|do not|no longer) (want|need|like)\b|\bno more\b/.test(c.s)) && !/\bcuts\b/.test(c.s) && !/\bdrop a\b/.test(c.s) || LOUD.test(c.s) || QUIET.test(c.s) || /\b(move|shift|slide|push)\b/.test(c.s))); }],
  ['trackedit', c => !!trackIn(c) && (REMOVE.test(c.s) || LOUD.test(c.s) || QUIET.test(c.s) || /\b(mute|unmute|solo|only play|silence)\b/.test(c.s))],
  ['mix', c => /\b(1|one) (right )?after (the other|another)\b|\bback to back\b|\b(mix|combine|connect|join|stitch|medley|merge|blend|mash|mashup|crossfade|put)\b.*\b(songs?|tracks?|together|all|them|these|medley|everything|both|1|2)\b|\bmedley\b|\bmash ?up\b|\b(1|one|single) (song|track|mix|routine|piece) (out of|from)\b|\b(turn|make) (these|them|this) into (1|one|a single)\b|\b(first|1st|one) (song|track)\b.*\b(second|2nd|next|other)\b|\b(transition|fade|go|crossfade)\b.*\b(between|into|from)\b.*\b(songs?|next (song|one)|other song)\b/.test(c.s) && !/\bput .* (at|before|after|on)\b(?!.*together)/.test(c.s)],
  ['censor', c => /\b(bleep|censor)\b|\b(swear|curse|cuss|bad|explicit|dirty|inappropriate|f|s|b)[- ]?(words?|language|lyrics?)\b|\bswear(s|ing)?\b|\bcurs(e|es|ing)\b|\bcuss(es|ing)?\b|\bprofanity\b|\binappropriate\b|\bclean version\b/.test(c.s) || /\bmute\b(?! (the |all the |her |his )*(singer|singing|vocals?|voices?|lyrics))|^silence (T\d|the \w+|this|that|it|S\d)/.test(c.s) && !/\b(add|insert|put|of silence)\b/.test(c.s)],
  ['tone', c => /\bless boom\w*\b/.test(c.s)],
  ['sfx', c => { const k = soundIn(c.s); if (/\b(sound (effect )?(of|like)|\w+ (sound|noise|sfx|sound effect)|sound effect)\b/.test(c.s) && ADD.test(c.s) && !toneIn(c.s) && !/\b(make (it|this|the \w+)? ?sound|better|the sound)\b/.test(c.s)) return true; return !!k && (ADD.test(c.s) || /\b(at|on|before|after|when) /.test(c.s) || c.s.split(' ').length <= 3) && !/\bfad/.test(c.s) && !(k === 'swell' && /volume/.test(c.s)); }],
  ['vocals', c => VOICE.test(c.s) && (REMOVE.test(c.s) || /\b(no|less|quieter|lower|softer|reduce|mute|isolate|too loud)\b|\bturn\b.*\bdown\b/.test(c.s)) && !/\b(clear|hear|louder|talking)\b|\b(voices?|sing\w*)( sounds?)? (lower|deeper|higher)\b/.test(c.s) || /\b(instrumental|karaoke|minus one|backing track|no words|acapella)\b/.test(c.s) && !/\bpart\b/.test(c.s)],
  ['silence_trim', c => /\b(silence|silent|dead air|dead space|blank|empty|quiet (part|bit|space|gap)|nothing)\b/.test(c.s) && REMOVE.test(c.s)],
  ['silence_add', c => (/\b(silence|silent|pause|gap|space|quiet|rest|break|breath|dead air|nothing|delay|wait|blank)\b/.test(c.s) && !/\bvolume\b/.test(c.s) && (ADD.test(c.s) || /\bof (silence|quiet|nothing)\b/.test(c.s)) && !/\b(quiet(er)? (part|the)|make it quiet)\b/.test(c.s) || c.times.length && /\bT\d (before|until) (the |it |my )?(song|music|it|dancers?|track)( \w+)?( starts?| begins?| comes in| plays)?$/.test(c.s) && !REMOVE.test(c.s)) && !(/\bbreak\b/.test(c.s) && !c.times.length && !/\badd\b/.test(c.s))],
  ['ramp', c => (/\b(gradual(ly)?|ramp|ritard\w*|accelerando|wind(s|ing)? down|slowly|over time|little by little|more and more|slower and slower|faster and faster|to a (stop|halt))\b/.test(c.s) && (SLOW.test(c.s.replace('slowly', '')) || FAST.test(c.s) || /\b(tempo|speed|wind)\b/.test(c.s)) || /\b(slow|speed)(s|ing)?( it| the (song|music))?( down| up)? (at|toward|towards|into|near|before|for) the (very )?end\b/.test(c.s)) && !/\bfad|loud|quiet|volume\b/.test(c.s)],
  ['swell', c => /\b(gradual(ly)?|slowly|build(s|ing)?|get(s|ting)?|crescendo|swell|over time|grow(s|ing)?)\b/.test(c.s) && /\b(louder|quieter|softer|crescendo|volume|loud|intensity)\b/.test(c.s) && !/\b(start|begin|beginning|intro|fade)\b/.test(c.s) || /\bcrescendo\b/.test(c.s)],
  ['ending', c => COMPLAIN_END.test(c.s) && !/\bfad/.test(c.s) && !/\bT\d\b/.test(c.s)],
  ['fade', c => /\bfad(e|es|ed|ing)\b/.test(c.s) || /\b(start|begin|come|comes|ease)(s|ing)?( it| in| out)? (soft(ly)?|quiet(ly)?|gent(ly|le)|in slow(ly)?|slow(ly)? and get)\b|\b(gradual|slow|soft|gent)\w* (come|start|begin|build) (in|up)\b|\bdie (out|down)\b|\bease (in|out|into)\b|\btaper\b|\btrail off\b/.test(c.s)],
  ['level', c => /\bloud\b.*\bquiet\b|\bquiet\b.*\bloud\b|\b(even|level|balance)( \w+)? out\b|\beven (volume|loudness)\b|\b(uneven|inconsistent|all over the place)\b|\bmore (even|consistent)\b|\bvolume (jumps|changes|goes|varies)\b|\bvolume (steady|even|consistent|level|balanced)\b|\bsteady volume\b|\bcompress\w*\b/.test(c.s)],
  ['loudness', c => /\b(normali[sz]e\w*|loudness|(same|match|standard|consistent) (the )?(volume|level|loudness)|same (volume|level) as|as loud as|volume(s)? (\w+ )?the same)\b|\bmatch\b.*\b(volume|other songs?|level)\b/.test(c.s) && !/\b(tempo|bpm|speed|beat)\b/.test(c.s)],
  ['practice', c => /\b(practi[cs]e|rehears\w*|learn(ing)?|drill|warm[- ]?up|teach(ing)?|for (the )?(kids|little ones|class|now))\b/.test(c.s) && (SLOW.test(c.s) || FAST.test(c.s) || pct(c.s) || /\b(speed|tempo)\b/.test(c.s)) && !/\bpermanent/.test(c.s)],
  ['endat', c => /\b(ends?|stops?|finish(es)?|cut (it )?off|chop (it )?off|cut (it |the song )?(right )?(at|after)|be (done|over))( (it|the song|the music|the track|this))?( off)?( the end)?( right)?( somewhere)? (at|by|around|after|before|on|with|right after) (about |around |the )?(T\d|S\d|end of)/.test(c.s) && !/\bfirst|last T/.test(c.s) && !(c.s.match(/T\d/g) || [])[1] && !/\bstart/.test(c.s)],
  ['startat', c => /\b(starts?|begins?|kick off|come in|open)( (it|the song|the music|the track|this|off|playing|when [^T]*))*( right)? (at|from|on|with|after|around) (about |around |the )*(T\d|S\d|beat)/.test(c.s) && !/\bplay|\bfad/.test(c.s) || /\bstart (it )?later\b|\bskip (to|ahead to|straight to)\b/.test(c.s)],
  ['crop', c => /^use (the |that )?(part |section |bit )?(from |between )?(T\d|S\d|first|last)/.test(c.s) || !/\b(over and over|keep playing|on repeat|loop\w*)\b/.test(c.s) && ( /\b(only|just|crop|isolate|nothing but)\b/.test(c.s) && /\b(keep|use|want|crop|part|isolate|need|play|from|save|give|only (the )?(S\d|T\d))\b/.test(c.s) && !/^play/.test(c.s) && !/\bnot only\b/.test(c.s) || /\ball (i|we) (need|want)\b/.test(c.s) && !!(c.times.length || c.secs.length) && !!(c.times.length || c.secs.length || hasSel()) || /\bkeep\b/.test(c.s) && /\b(from|between|T\d (to|-) T\d|S\d|first|last|selection|this part)\b/.test(c.s) || /\bget rid of everything (but|except)|\b(remove|delete|cut) everything (but|except)\b/.test(c.s))],
  ['delete', c => /^(cut|remove|delete|drop|skip|lose|take out) (everything |all |the part |it )?(up to|until|before|after|past) /.test(c.s)],
  ['length', lengthTest],
  ['loop', c => /\bloop(s|ing)?\b|\b(over and over|on repeat|keep playing|non ?stop|again and again)\b/.test(c.s) && !/\b\d+ times\b/.test(c.s)],
  ['split', c => /^(split|slice|divide|cut (it )?in (two|2)|chop it in)\b/.test(c.s) && !/\bhalf\b/.test(c.s)],
  ['reverse', c => /\b(revers(e|ed|ing)|backwards?)\b/.test(c.s)],
  ['repeat', c => /\b(repeat(s|ed)?|twice|thrice|\d+ times|double (the )?(S\d|intro|ending|T\d)|once more|one more time|1 more time|again|a second time|extra S\d|another S\d|duplicate)\b/.test(c.s) && !/\bdouble (the )?(speed|time|tempo)\b|\btwice as\b/.test(c.s)],
  ['pitch', c => /\b(pitch(ed)?|key|semitones?|half[- ]?steps?|whole[- ]?steps?|octaves?|transpose|chipmunks?|deeper|notes? (higher|lower|up|down)|(sing|sound|voice)s? (higher|lower|deeper|too (high|low)))\b/.test(c.s) || /\b(higher|lower)$/.test(c.s) && !/\bvolume\b/.test(c.s)],
  ['tempo', c => !/\bvolume\b/.test(c.s) && (SLOW.test(c.s) || FAST.test(c.s) || /\b(\d+(\.\d+)?\s*x\b|bpm|half speed|double speed|(change|set|match|adjust|different) (the )?(speed|tempo)|speed|tempo)\b/.test(c.s))],
  ['play', c => /^(play|preview|listen|let me (hear|listen)|hear|start playing|press play|resume|go$|skip to|jump to|go to)\b/.test(c.s) && !/\bplay it at \d+%/.test(c.s)],
  ['reverb', c => /\b(reverb|spacious|cathedral|church|echo(e?y)?|echoes|delay)\b/.test(c.s)],
  ['punch', c => /\b(punch(ier|y)?|tighter|more powerful|fuller)\b/.test(c.s)],
  ['tone', c => !!toneIn(c.s) && !/\bready for\b/.test(c.s) && !(toneIn(c.s) === 'vocal clarity' && !/\b(clear|clearer|hear|louder|up|stand|understand|bring|more|boost|make out)\b/.test(c.s)) && !/\bword\b/.test(c.s)],
  ['volume', c => LOUD.test(c.s) || QUIET.test(c.s) || /\b(volume|\d+ ?db|decibels?|loud|gain)\b/.test(c.s)],
  ['delete', c => REMOVE.test(c.s) && !(/\bcut\b/.test(c.s) && !c.times.length && !c.secs.length && !hasSel() && /^cut (it|this|the song|the music)?$/.test(c.s)) || /\bstart later\b/.test(c.s) || /^no S\d$|\bdon't (want|need|like) (the )?(S\d|T\d|first|last|part|beginning)\b/.test(c.s)],
  ['move', c => /\b(move|swap|switch|rearrange|put S\d (before|after))\b/.test(c.s)],
  ['asklen', c => /\b(too long|too short|shorter|longer|shorten|extend|lengthen|trim it|cut (it|this|the song|the music|down)|edit (it|this)|length|competition (cut|edit|version))\b/.test(c.s) || /^cut$/.test(c.s)],
  ['polish', c => /\b(sound(s|ing)?|make it) (\w+ )?(good|great|better|nice(r)?|right|professional|pro|clean(er)?|smooth(er)?|natural|seamless|polished|amazing|perfect|awesome)\b|\bmake it smooth\b|\bpolish\b|\bclean(ed)?( \w+)? ?up\b|\b(smooth|tidy|master)\b|\bfix (it|this|everything|the (sound|audio|quality|music|song))?\b|\bfix$|\b(better|good|improve|higher) (the )?(quality|sound)\b|\bimprove\b|\benhance\b|\bseamless\b|\bsounds? (bad|terrible|awful|off|weird|rough|horrible)\b|\bflows?\b|\b(do|work) your (thing|magic)\b|\blike a (real )?(pro|professional|studio)\b|\bready for (the |a )?(show|stage|competition|recital|performance)\b|\b(show|stage|competition|recital)[- ]ready\b|\bready for (the )?(show|stage|competition|recital)\b/.test(c.s)],
  ['sfx', c => /^(add|put|drop|throw|insert|play|include)( in)? (an?|some) (?!T\d|S\d)[a-z ]{3,22}? (at|on|before|when|after|during|right)\b/.test(c.s)]
];
function lengthTest(c) {
  const s = c.s, T = c.times.filter(x => x.k !== 'beats');
  if (/\b(in|by) half\b|\bhalf (as long|the length|its length|of it)\b|\btwice as long\b|\bdouble (the |its )?length\b/.test(s) && !/\b(first|second|last) half\b/.test(s)) return true;
  if (T.length !== 1) return false;
  if (/\b(first|last|final|opening) (about )?T\d|\bT\d (at|off|of|from) (of )?(the )?(very )?(end|start|beginning|front)\b|\b(from|after|before|past|between|at|around the|until|starting|by|over|into) T\d|\bT\d (on|onwards?|before|after|into)\b|\bfad|\b(mark|play|jump|go|move|skip) |\bS\d\b/.test(s) && !/\b(come in|be|is|has to|max|limit)\b.*\b(at|by) (about |around )?T\d/.test(s)) return false;
  if (/^(about |around |like |exactly |maybe |only |to |under |now |no )*T\d( long| max| total| version| exactly| instead| or less| cut| edit| song)*$/.test(s)) return true;
  if (/\bT\d (shorter|longer|less|more|too (long|short)|over|off|out|away)\b|\b(take|shave|cut|trim|lose|knock|remove|chop|drop|add) (off |out |another |about |around |like |maybe |roughly |at least )*T\d( off| out| from| of (it|the song|music))?/.test(s)) return true;
  return /\b(cut|trim|shorten|chop|edit|make|get|bring|reduce|fit|keep|extend|lengthen|stretch|be|is|has|limit|max(imum)?|long|length|version|under|within|than|needs?|should|must|want|condense|squeeze|turn|down|longer|shorter|competition|solo|duet|group|allowed|only|to)\b/.test(s);
}
function trackIn(c) {
  const s = c.s; let m;
  if (/countin/.test(s)) return P.S.tracks.find(t => t.kind === 'count');
  if (/\b(voice ?over|recording|my voice|announcement)\b/.test(s)) return P.S.tracks.find(t => t.kind === 'voice');
  if ((m = s.match(/\b(?:track|song) (?:number |#)?(\d)\b/))) return (/song/.test(m[0]) ? P.S.tracks.filter(t => t.kind === 'audio') : P.S.tracks)[+m[1] - 1];
  if ((m = s.match(/\b(first|second|third|last) (song|track)\b/))) { const a = P.S.tracks.filter(t => t.kind === 'audio'); return a.length > 1 ? m[1] === 'last' ? a[a.length - 1] : a[ORD[m[1]] - 1] : null; }
  if (P.S.tracks.length > 1) return P.S.tracks.find(t => t.name.length > 3 && s.includes(t.name.toLowerCase()));
  return null;
}
const byRule = c => { for (const [n, t] of RULES) { try { if (t(c)) return n; } catch (e) { if (e.ask) return n; } } return null; };
/* When no rule fits, compare the wording with a few hundred real example requests and go with the closest,
   but only when it is clearly closer than everything else. */
let IDX = null;
const STOP = new Set('the a an to it of in and is at for on my this that i you be with me we our so can do its'.split(' '));
const toks = s => { const w = s.toLowerCase().replace(/T\d/g, ' timeval ').replace(/S\d/g, ' partval ').replace(/\d+(:\d+)?%?/g, ' numval ').match(/[a-z']+/g) || [], o = []; for (const x of w) { if (STOP.has(x)) continue; const st = x.replace(/(ing|ed|er|ly|es|s)$/, ''); o.push('w:' + (st.length > 2 ? st : x)); const p = '^' + x + '$'; for (let i = 0; i + 3 <= p.length; i++) o.push(p.slice(i, i + 3)); } for (let i = 0; i + 1 < w.length; i++) o.push('b:' + w[i] + ' ' + w[i + 1]); return o; };
function index() {
  const docs = (window.WAVLY_EXAMPLES || []).map(([act, t]) => ({ act, t, k: toks(mark(AI.normalize(t)).s) })), df = new Map();
  docs.forEach(d => new Set(d.k).forEach(x => df.set(x, (df.get(x) || 0) + 1)));
  const wt = x => (x[1] === ':' ? x[0] === 'w' ? 2.4 : 1.6 : 0.55) * Math.log(1 + docs.length / (1 + (df.get(x) || 0)));
  const vec = k => { const m = new Map(); for (const x of k) m.set(x, wt(x)); let n = 0; for (const v of m.values()) n += v * v; return { m, n: Math.sqrt(n) || 1 }; };
  docs.forEach(d => { d.v = vec(d.k); }); return { docs, vec };
}
AI.similar = function (s) {
  IDX = IDX || index(); const q = IDX.vec(toks(s)), best = new Map();
  for (const d of IDX.docs) { let dot = 0; for (const [k, w] of d.v.m) if (q.m.has(k)) dot += w * w; const v = dot / (d.v.n * q.n); if (v > ((best.get(d.act) || {}).v || 0)) best.set(d.act, { act: d.act, v, t: d.t }); }
  return [...best.values()].sort((a, b) => b.v - a.v);
};
AI.classify = c => { const a = byRule(c); if (a) return a; if (c.s.split(' ').length < 2) return null; const m = AI.similar(c.s); return m[0] && m[0].v > 0.47 && m[0].v > (m[1] ? m[1].v : 0) * 1.12 ? m[0].act : null; };

// ---------- 5. Do it ----------
const M = AI.memory = { act: null, clause: '', range: null, entry: null, pending: null };
const picks = (tpl, L) => L.map(x => ({ label: x, say: tpl(x) }));
// the part to work on, with the selection as the quiet default
function part(c, one) {
  const r = range(c, one); if (r) { M.range = r.r[r.r.length - 1]; return r; }
  if (hasSel()) return { r: [[P.sel.a, P.sel.b]], from: 'sel' };
  return { r: [[0, P.end()]], from: 'whole' };
}
async function each(c, one, fn) { // apply to every matching part, back to front so times stay true
  const p = part(c, one), rs = p.r.slice().sort((a, b) => b[0] - a[0]), out = [];
  for (const [a, b] of rs) { const x = await fn(a, b, p); out.unshift(typeof x === 'string' ? x : x.msg); if (x && x.nochange) return x; }
  const res = { msg: out.join('. ') };
  if (p.from === 'sel') { res.msg += '. I only changed the part you have selected'; res.whole = true; }
  return res;
}
const askWhere = (c, q, verb) => new Ask(q, P.S.sections.slice(0, 6).map(s => ({ label: `${O.secName(s, false)} ${O.range(s.a, s.b)}`, say: `${verb} ${fmt(s.a)} to ${fmt(s.b)}` })), t => `${verb} ${t}`);
const setChoices = ['1:30', '2:00', '2:30', '3:00'];

const fitChoices = r => ({ ...r, choices: r.cuts && r.cuts.length ? [...r.cuts.map((k, i) => ({ label: r.cuts.length > 1 ? `Hear cut ${i + 1}` : 'Hear the cut', at: Math.max(0, k - 4) })), ...(O.fit.plans.length > 1 ? [{ label: 'Try a different cut', say: 'try a different cut' }] : [])] : O.fit && O.fit.plans.length > 1 ? [{ label: 'Hear the ending', at: Math.max(0, P.end() - 9) }, { label: 'Keep the real ending instead', say: 'try a different cut' }] : null });
const DO = {
  chat: async c => ({ msg: /thank|thx|ty/.test(c.s) ? 'You’re welcome! What’s next?' : /^(hi|hello|hey|yo|good (m|e|a))/.test(c.s) ? 'Hi! Tell me what you’d like to do with the song, like “cut to 2:30 and make it sound good”.' : 'Glad to hear it! Tell me what’s next, or press Export when you’re ready.', nochange: true }),
  orig: async () => { P.jump(P.originalIndex()); return { msg: 'You’re back to the original song. Your edits are still in History if you want them.', nochange: true, jumped: true }; },
  startover: async () => { throw new Ask('Do you want to hear it from the beginning, or go back to the original song?', [{ label: 'Play from the beginning', say: 'play from the beginning' }, { label: 'Back to the original song', say: 'back to the original' }]); },
  recut: async (c, x) => { // swap the cut, then redo whatever was asked for after it
    const st = P.history.stack, F = O.fit, i = F ? st.indexOf(F.after) : -1, later = i >= 0 ? st.slice(i, P.history.idx + 1) : [], redo = later.flatMap(e => e.cl || []), hand = later.some(e => !e.cl);
    const r = fitChoices(await O.recut()); let n = 0; x.didLength = true; x.L = F.L || x.L;
    for (const t of redo) { try { await runClause(t, x); n++; } catch (e) { /* that step no longer fits this version */ } }
    x.cl = redo; return { ...r, msg: r.msg + (n ? `. I put your other change${n > 1 ? 's' : ''} back on top` : '') + (hand ? '. Edits you made by hand after the cut need doing again' : '') };
  },
  undo: async (c) => {
    if (P.history.idx <= P.originalIndex()) return { msg: 'There’s nothing left to undo. This is the original song.', nochange: true };
    let n = 1; const m = c.s.match(/\b(\d+) (?:times|steps|things|changes)|\blast (\d+)\b/); if (m) n = Math.min(+(m[1] || m[2]), P.history.idx - P.originalIndex());
    const label = P.history.stack[P.history.idx].label; P.jump(Math.max(P.originalIndex(), P.history.idx - Math.max(1, n)));
    return { msg: `Undone: ${n > 1 ? `the last ${n} changes` : label.replace(/^Assistant: /, '“') + (/^Assistant/.test(label) ? '”' : '')}`, nochange: true, jumped: true, choices: O.fit && O.fit.plans.length > 1 && /cut|\d:\d\d/.test(label) ? [{ label: 'Try a different cut', say: 'try a different cut' }] : null };
  },
  redo: async () => P.canRedo() ? (P.redo(), { msg: 'Put it back.', nochange: true, jumped: true }) : { msg: 'There’s nothing to redo.', nochange: true },
  help: async () => ({ help: true, nochange: true }),
  howto: async c => { const q = c.s.replace(/^(how (do|can|would|should) (i|you|we)|how to|where (do|can) i|can i|show me how( to)?|teach me( to| how to)?)\s*/, ''); return { msg: '', howto: q, nochange: true, choices: AI.classify({ ...c, s: q }) && !/show mode|recital|print|install/.test(q) ? [{ label: 'Do it for me', say: q }] : null }; },
  sections: async () => { await O.ensureBeats(); return { msg: O.listSections(), nochange: true, choices: P.S.sections.slice(0, 7).map(s => ({ label: `Play ${O.secName(s, false).toLowerCase()}`, say: `play from ${fmt(s.a)}` })) }; },
  bpm: async () => ({ msg: await O.detectBeats(), nochange: true, soft: true }),
  lengthq: async () => ({ msg: `The song is ${fmt(P.end())} long.`, nochange: true }),
  loopoff: async () => { P.S.loop.on = false; P.refreshPlayback(); return { msg: 'Loop is off.', nochange: true }; },
  stop: async (c, x) => { x.ui.stop(); return { msg: 'Stopped.', nochange: true }; },
  play: async (c, x) => { const r = /\bS\d|T\d|middle|last|end/.test(c.s) ? range(c) : null, p = r ? r.r[0][0] : point(c, null); const from = p != null ? p : /\b(from the (start|beginning|top)|whole|entire|again|over)\b/.test(c.s) ? 0 : P.position(); x.ui.play(from); return { msg: `Playing from ${fmt(from)}.`, nochange: true }; },
  save: async (c, x) => { x.after.push(() => x.ui.saveProject()); return { msg: 'Saving your project.', nochange: true }; },
  export: async (c, x) => { const f = /\bwav\b/.test(c.s) ? 'wav' : 'mp3'; x.after.push(() => x.ui.exportDialog({ format: f })); return { msg: `Opening the ${f.toUpperCase()} export.`, nochange: true }; },
  countscale: async c => { await O.ensureBeats(); return O.scaleCounts(/\b(too slow|twice as fast|double)\b/.test(c.s)); },
  waltz: async c => { await O.ensureBeats(); return O.setCycle(/\b(8|eights)\b/.test(c.s) ? 8 : 6); },
  countone: async c => { await O.ensureBeats(); const p = point(c); if (p == null) throw new Ask('Where does count 1 land? Type the time, or right-click that beat on the timeline and choose “Count 1 is here”.', [], t => `count 1 is at ${t}`); return O.setCountOne(p); },
  counts: async (c, x) => { const on = !/\b(hide|turn off)\b/.test(c.s); await O.ensureBeats(); x.ui.setCounts(on); return { msg: on ? 'The counts are showing above the music.' : 'Counts are hidden.', nochange: true }; },
  countin: async c => O.countIn(/\bclap/.test(c.s) ? 'clap' : /\b(click|woodblock|metronome|beep|tick)/.test(c.s) ? 'click' : /\b(voice|say|spoken|speak|saying|talking)\b/.test(c.s) ? 'voice' : null, /fullcountin|\bfull\b|\b8 beats\b|\bwhole\b/.test(c.s) ? 'full' : 4),
  setsec: async c => { const x = c.secs[0]; let a, b; const i = c.s.match(/T(\d) (?:to|-|until) T(\d)/); if (i) { a = c.times[i[1]].t; b = c.times[i[2]].t; } else if (c.times.length) { a = c.times[0].t; const nx = P.S.sections.find(s => s.a > a + 4); b = nx ? nx.a : P.end(); } else if (hasSel()) { a = P.sel.a; b = P.sel.b; } else throw new Ask('Select that part on the timeline first, then tell me again.'); const nm = x ? x.named ? x.named.name : x.type : (c.raw.match(/"\s*(.+?)\s*"|(\w+) part/) || []).slice(1).find(Boolean) || 'part'; return O.setSection(nm, a, b); },
  marker: async (c, x) => { const n = x.rawText.match(/\b(?:called|named|labell?ed|as|saying|for)\s+["'“‘]?([^"'”’,.]+)/i); return O.addMarker(point(c, c.times[0] ? c.times[0].t : P.position()), n ? n[1].trim().replace(/^the /i, '').replace(/^\w/, z => z.toUpperCase()) : null); },
  fxedit: async c => { const k = soundIn(c.s); if (/\b(move|shift|slide|push)\b/.test(c.s)) { const p = point(c); if (p == null) throw new Ask('Where should I move it to?', [], t => `${c.raw} to ${t}`); return O.fxEdit(k, 'move', p); } if (LOUD.test(c.s)) return O.fxEdit(k, 'gain', 5 * size(c.s)); if (QUIET.test(c.s)) return O.fxEdit(k, 'gain', -6 * size(c.s)); return O.fxEdit(k, 'del'); },
  trackedit: async c => {
    const t = trackIn(c), n = `“${t.name}”`;
    if (/\bunmute\b/.test(c.s)) { t.mute = false; return `Unmuted ${n}`; } if (/\b(solo|only play)\b/.test(c.s)) { P.S.tracks.forEach(x => { x.solo = x === t; }); return `Playing only ${n}`; }
    if (LOUD.test(c.s) || QUIET.test(c.s)) { const up = LOUD.test(c.s); t.vol = Math.max(0.05, Math.min(1.5, t.vol * D.dbToGain((up ? 4 : -5) * size(c.s)))); return `Made ${n} ${up ? 'louder' : 'quieter'}`; }
    if (/\b(mute|silence)\b/.test(c.s)) { t.mute = true; return `Muted ${n}`; }
    P.S.tracks = P.S.tracks.filter(x => x !== t); P.targets = P.targets.filter(x => x !== t.id); return `Removed ${n}`;
  },
  mix: async c => { const d = c.times.find(t => t.k !== 'clock'); return O.mixTracks(null, Math.max(0.05, Math.min(16, d ? d.t : /\b(quick|short|tight)\b/.test(c.s) ? 1.5 : /\b(long|slow|smooth)\b/.test(c.s) ? 6 : /\b(no|without) (cross)?fade|\bback to back\b/.test(c.s) ? 0.05 : 4)), /\b(beat ?match|same (tempo|bpm|speed)|match\w* (the )?(tempo|bpm|beats?|speed)|on beat)\b/.test(c.s)); },
  censor: async c => {
    let r = null; const two = /T\d ?(to|-|and|until|through) T\d|between/.test(c.s), mode = /\bbleep/.test(c.s) ? 'bleep' : /\brevers|backwards/.test(c.s) ? 'reverse' : /\b(mute|silence)\b/.test(c.s) ? 'mute' : null;
    if (two && !(c.times.length === 2 && c.times[1].t - c.times[0].t > 12 && /\band\b/.test(c.s))) r = range(c).r;
    else if (c.times.length) r = c.times.filter(t => t.k === 'clock' || c.times.length === 1).map(t => [t.t - 0.05, t.t + 0.6]);
    else if (hasSel()) r = [[P.sel.a, P.sel.b]];
    else if (c.secs.length) r = range(c).r;
    if (!r) throw new Ask('I can’t tell which words are bad ones by ear, so show me where. Type the time (like “1:02 to 1:03”), or drag across the word on the timeline and ask again.', [], t => `${mode || 'mute'} ${t}`);
    const out = []; for (const [a, b] of r) out.push(await O.censor(Math.max(0, a), b, mode)); if (r.length === 1) M.range = r[0];
    return { msg: out.join('. ') + (c.times.length === 1 && !two ? '. If it missed the word, zoom in and drag across it, then say “bleep this”' : ''), listen: Math.max(0, r[0][0] - 2) };
  },
  sfx: async (c, x) => {
    const k = soundIn(c.s);
    if (!k) { const n = (c.raw.match(/\b(?:an?|the|some) (.+?) (?:sound|noise|sfx)/) || c.raw.match(/\b(?:an?|some) ([a-z ]{3,22}?) (?:at|on|before|when|after|during|right)\b/) || [])[1]; throw new Ask(`${n ? `I don’t have a “${n}” sound` : 'Which sound would you like'}${n ? '. These are the ones I have' : ''}:`, Object.keys(D.SFX).slice(0, 19).map(x => ({ label: D.SFX[x].label, say: `add a ${D.SFX[x].label.toLowerCase()}${c.times.length ? ' at ' + fmt(c.times[0].t) : ''}` }))); }
    let pts; if (/\bwhen (it|that) (hits|starts|drops|comes|begins)|\b(right there|same (spot|time|place)|at the same time)\b/.test(c.s) && x.pt != null) pts = [x.pt]; else
    if (/\b(cuts?|transitions?|joins?|splices?|where (you|i|it) cut)\b/.test(c.s)) { if (!O.lastCuts.length) throw new Ask('I haven’t made any cuts in this song yet. What time should it go at?', [], t => `add ${k} at ${t}`); pts = O.lastCuts.slice(); }
    else if (/S\d/.test(c.s) && c.secs[0].plural) pts = resolve(c.secs[0]).map(s => s.a);
    else if (c.times.filter(t => t.k === 'clock').length > 1) pts = c.times.filter(t => t.k === 'clock').map(t => t.t);
    else pts = [point(c, c.times[0] ? c.times[0].t : P.position())];
    x.pt = pts[0]; const out = []; for (const p of pts) { const lead = ['whoosh', 'rewind', 'scratch'].includes(k) && (pts.length > 1 || /\b(cuts?|before|into|transition)\b/.test(c.s)) ? D.SFX[k].sec * (k === 'whoosh' ? 0.55 : 0.95) : 0; const e = p >= P.end() - 0.05 && !['applause', 'boom', 'impact', 'ding', 'airhorn', 'thunder'].includes(k); out.push(await O.sfx(k, Math.max(0, p - lead), e)); }
    return { msg: out.length > 2 ? `Added a ${D.SFX[k].label.toLowerCase()} in ${out.length} places` : out.join('. '), listen: Math.max(0, pts[0] - 2), more: `move the ${D.SFX[k].label.toLowerCase()}` };
  },
  vocals: async c => each(c, 'all', (a, b) => O.vocalReduce(a, b, /\b(reduce|lower|less|quieter|softer|down|a little|some|too loud)\b/.test(c.s) ? 0.6 : 1)),
  silence_trim: async c => O.trimSilence(/\b(end|ending)\b/.test(c.s) ? 'end' : /\b(start|beginning|front|before)\b/.test(c.s) ? 'start' : 'both'),
  silence_add: async c => { const d = c.times.find(t => t.k !== 'clock') || (c.times.length > 1 ? c.times[0] : null), rest = { ...c, times: c.times }; let at = c.times.find(t => t.k === 'clock' && t !== d); at = at ? at.t : /S\d|here|playhead|middle|half/.test(c.s) ? point(rest) : /\b(end|after the (song|music))\b/.test(c.s) ? P.end() : 0; return O.insertSilence(at, d ? d.t : 2); },
  ramp: async c => { const down = !FAST.test(c.s); let r = null; if (/T\d|S\d|middle|half|select/.test(c.s)) r = range(c); let [a, b] = r ? r.r[0] : hasSel() ? [P.sel.a, P.sel.b] : [Math.max(0, P.end() - Math.min(P.end() / 4, O.period() * 16)), P.end()]; const p = pct(c.s), to = p ? p > 0.45 ? p : down ? 1 - p : 1 + p : down ? [0.85, 0.75, 0.6][size(c.s) < 1 ? 0 : size(c.s) > 1 ? 2 : 1] : 1.25; return O.ramp(a, b, 1, to); },
  swell: async c => { const down = /\b(quieter|softer)\b/.test(c.s), p = part(c, 'first'), [a, b] = p.from === 'whole' && !/\bwhole\b/.test(c.s) ? [Math.max(0, P.end() - P.end() / 4), P.end()] : p.r[0]; return down ? O.swell(a, b, 1, 0.35) : O.swell(a, b, 0.4, 1); },
  ending: async c => ({ msg: await O.smoothEnding(), listen: Math.max(0, P.end() - 8), choices: [{ label: 'Fade it out instead', say: 'undo and fade out the last 5 seconds' }] }),
  fade: async c => {
    const s = c.s, out = [], q = /\b(quick|fast|short|sharp)\b/.test(s) ? 0.4 : /\b(slow(ly)?|long|gentle|gently|gradual(ly)?|smooth)\b/.test(s) ? 2 : 1;
    const softStart = /\b(gradual|slow|soft|gent)\w* (come|start|begin|build) (in|up)\b|\bease into\b/.test(s) || /\b(start|begin|come|ease)\w*( \w+)? (soft|quiet|gent|in|slow)/.test(s) && !/\bout\b/.test(s);
    let fin = softStart && !/\bfad/.test(s) || /\bfad\w*[- ]?(it |the \w+ |this |that |everything )?in\b(?! and out)|\bfades? in\b/.test(s), fout = /\b(out|away|down|off)\b/.test(s) || /\b(end|ending|outro|last|finish)\b/.test(s);
    if (!fin && !fout && /\b(start|beginning|intro|front|first)\b/.test(s)) fin = true;
    if (/\bboth\b|\bin and out\b|\b(beginning|start)\b.*\b(end|ending)\b|\b(end|ending)\b.*\b(beginning|start)\b|\beach end\b/.test(s)) fin = fout = true;
    if (fin && fout && !/\bboth\b|\bin and out\b|\bin\b.*\bout\b|beginning|start/.test(s)) fin = false;
    if (!fin && !fout) fout = true;
    const dur = c.times.find((t, i) => t.k !== 'clock' && !new RegExp(`(at|from|after|before) T${i}`).test(s)), end = P.end();
    const rg = /T\d ?(to|-|until|and|through) T\d|between|\bfirst T|\blast T|select|this part|T\d for T/.test(s) ? range(c).r[0] : c.secs.length && !/\b(before|after|at|into)\b/.test(s) ? range(c, fin && !fout ? 'first' : 'last').r[0] : null;
    if (fin) { const r = rg && !fout ? rg : [0, dur ? dur.t : 2.5 * q]; out.push(await O.fadeIn(r[0], Math.min(r[1], P.end() / 2 + r[0]))); }
    if (fout) {
      let r = rg && !(fin && rg[0] === 0) ? rg.slice() : null;
      if (!r) { const e = P.end(), by = s.match(/\b(?:by|end(?:ing)? at|done (?:at|by)|before) T(\d)/), at = s.match(/\b(?:at|from|starting(?: at)?|around|after) (?:about )?T(\d)/), i = at && c.times[at[1]], dd = dur ? dur.t : 4 * q;
        if (by) r = [Math.max(0, c.times[by[1]].t - dd), c.times[by[1]].t]; else if (i && (i.k === 'clock' || i !== dur)) r = [i.t, Math.min(e, i.t + dd)]; else if (/\b(before|after|at|into) (the )?S\d/.test(s)) { const p = point(c); r = [Math.max(0, p - (/after|at/.test(s) ? 0 : dd)), Math.min(e, p + (/after|at/.test(s) ? dd : 0))]; } else r = [Math.max(0, e - dd), e]; }
      out.push(await O.fadeOut(r[0], r[1]));
    }
    void end; return { msg: out.join('. '), listen: fout ? Math.max(0, P.end() - 9) : 0 };
  },
  level: async c => each(c, 'all', (a, b) => O.level(a, b)),
  loudness: async c => { const r = range(c, 'all'); return r ? O.normalize('loudness', r.r[0][0], r.r[0][1]) : O.normalize(/\bpeak\b/.test(c.s) ? 'peak' : 'loudness'); },
  practice: async (c, x) => { const p = pct(c.s), slow = !FAST.test(c.s), sz = size(c.s); let f = p ? p <= 0.45 || /\bby\b|\d+% (slower|faster)|(down|up) \d/.test(c.s) ? slow ? 1 - p : 1 + p : p : slow ? sz < 1 ? 0.9 : sz > 1 ? 0.7 : 0.8 : 1.1; f = Math.max(0.5, Math.min(1.5, Math.round(f * 20) / 20)); x.ui.setSpeed(f); return { msg: `Practice speed is now ${Math.round(f * 100)}%, same key. This only changes how it plays here, not the song itself.`, nochange: true, choices: [{ label: 'Back to normal speed', say: 'practice speed 100%' }, { label: 'Change the actual song instead', say: `slow the whole song to ${Math.round(f * 100)}% permanently` }] }; },
  endat: async c => { const s = c.s; let t; const m = s.match(/T(\d)/); if (m) t = c.times[m[1]].t; else { const x = sec(c, 0, 'last')[0]; t = /\bafter\b|\bend of\b|\bwith\b/.test(s) ? x.b : x.a; } const r = await O.endAt(t, /\b(hard|sharp|dead|immediately|sudden(ly)?|straight)\b/.test(s) ? 'hard' : /\bfad/.test(s) ? 'long' : /\b(beat|button|ring|big|strong)\b/.test(s) ? 'ring' : 'fade'); return { msg: r, listen: Math.max(0, P.end() - 8), choices: [{ label: 'End on a strong beat instead', say: `undo and end it on a strong beat at ${fmt(t)}` }] }; },
  startat: async c => { let t = c.secs.length ? sec(c, 0)[0].a : c.times.length ? c.times[0].t : null; if (t == null) { if (/\bbeat\b/.test(c.s)) { await O.ensureBeats(); const b = P.S.beat; t = b ? b.t[b.c.indexOf(1)] : null; } if (t == null) throw new Ask('What time should it start at?', [], x => `start the song at ${x}`); } if (t < 0.05) return { msg: 'It already starts there.', nochange: true }; const e = P.end(); if (t >= e - 1) throw new Error(`The song is only ${fmt(e)} long.`); P.arrange([[t, e]]); return { msg: `The song now starts at what was ${fmt(t)}. New length ${fmt(P.end())}`, listen: 0 }; },
  crop: async c => { if (/\bbut\b|\bexcept\b/.test(c.s)) c = { ...c, s: c.s.replace(/.*\b(but|except)\b/, '') }; const p = range(c, 'ask') || (hasSel() ? { r: [[P.sel.a, P.sel.b]] } : null); if (!p) throw askWhere(c, 'Which part do you want to keep?', 'keep only'); return O.crop(p.r[0][0], p.r[p.r.length - 1][1]); },
  length: async (c, x) => {
    const s = c.s, T = c.times.filter(t => t.k !== 'beats'), end = P.end(); let t;
    if (/\bhalf\b/.test(s) && !T.length) t = end / 2; else if (/\btwice as long|double\b/.test(s)) t = end * 2;
    else {
      const v = T[0].t, less = /\bT\d (shorter|less|too long|over|off|out|away)\b|\b(take|shave|lose|knock)\b.*T\d|\b(cut|trim|chop|remove|drop) (off |out |another |about |around |like |maybe |roughly |at least )*T\d (off|out|from|of)\b/.test(s), more = /\bT\d (longer|more|too short)\b|\badd (another |about )?T\d/.test(s);
      t = less ? end - v : more ? end + v : v;
      if (!less && !more && /\b(under|less than|below|shorter than)\b/.test(s)) t = v - 0.5;
      if (less && t < 5) throw new Error(`The song is only ${fmt(end)} long, so I can’t take off that much.`);
    }
    // asking for a different length right after a cut means: start again from the full song
    const F = O.fit; let again = []; if (F && F.after && F.after === P.history.stack[P.history.idx] && !/shorter|longer|off|out|more/.test(s) && t < F.end) { const i = P.history.stack.indexOf(F.before); if (i >= 0) { again = F.after.cl || []; P.restore(F.before); } }
    const r = await O.fitLength(t, { keep: keepRanges(x.L), noFade: x.L.noFade, style: /\b(hard|straight) cut\b/.test(s) ? 'hard' : null });
    x.didLength = true; if (typeof r === 'string') return r;
    if (O.fit) O.fit.L = x.L; for (const z of again) { try { await runClause(z, x); x.cl.push(z); } catch (e) { /* no longer fits */ } }
    return fitChoices(r);
  },
  asklen: async c => { throw new Ask(/longer|extend|short$|too short/.test(c.s) ? `How long should it be? It’s ${fmt(P.end())} now.` : `How long do you need it to be? It’s ${fmt(P.end())} now.`, picks(x => `cut to ${x}`, setChoices.filter(x => { const [m, s] = x.split(':'); return +m * 60 + +s < P.end() || /longer|extend|too short/.test(c.s); })), t => `cut to ${t}`); },
  loop: async c => { const p = range(c, 'first') || (hasSel() ? { r: [[P.sel.a, P.sel.b]] } : /\b(song|it|this|everything)\b/.test(c.s) ? { r: [[0, P.end()]] } : null); if (!p) throw askWhere(c, 'Which part should I loop?', 'loop'); const m = O.setLoop(...p.r[0]); return { msg: m, nochange: true, act: 'loop', choices: [{ label: 'Play the loop', at: P.S.loop.a }, { label: 'Slow it to 80%', say: 'practice speed 80%' }, { label: 'Stop looping', say: 'stop looping' }] }; },
  split: async c => O.split(point(c, P.position())),
  reverse: async c => each(c, 'first', O.reverse),
  repeat: async c => { const p = range(c, 'last') || (hasSel() ? { r: [[P.sel.a, P.sel.b]] } : null); if (!p) { if (M.act && /^(do (it|that) )?(again|once more|one more time|1 more time)$/.test(c.s)) return again(); throw askWhere(c, 'Which part should I repeat?', 'repeat'); } const m = c.s.match(/\b(\d+) (?:more |extra |total )?times\b/); let n = /\btwice\b|\b2 times\b/.test(c.s) ? 1 : m ? +m[1] - 1 : 1; if (/\bmore times\b|\bextra\b/.test(c.s) && m) n = +m[1]; const r = await O.repeat(...p.r[0], Math.max(1, Math.min(12, n))); return { msg: r, choices: O.lastCuts.length ? [{ label: 'Hear the join', at: Math.max(0, O.lastCuts[0] - 4) }] : null }; },
  pitch: async (c, x) => { const down = /\b(down|lower|drop|deep(er)?|decrease|reduce|flat|too high)\b/.test(c.s) && !/\btoo low\b/.test(c.s); let n = size(c.s) > 1 ? 4 : size(c.s) < 1 ? 1 : 2, m; if ((m = c.s.match(/(\d+(?:\.\d+)?) ?(?:semitones?|half[- ]?steps?|keys?|steps?|notes?)/))) n = +m[1]; else if ((m = c.s.match(/(\d+) ?whole[- ]?steps?/))) n = 2 * +m[1]; else if (/\boctave/.test(c.s)) n = 12; else if ((m = c.s.match(/\bby (\d+)\b|\b(?:key|pitch)(?: up| down)? (\d+)\b(?!%)/))) n = +(m[1] || m[2]); else if (/\bhalf[- ]?step\b/.test(c.s)) n = 1; n = Math.max(1, Math.round(Math.min(12, n) * x.k)); return each({ ...c, times: c.times.filter(t => t.k !== 'beats') }, 'all', (a, b) => O.pitch(a, b, down ? -n : n)); },
  tempo: async (c, x) => {
    const s = c.s, slow = SLOW.test(s) && !/\btoo slow\b/.test(s), p = pct(s), sz = size(s); let f, m;
    if ((m = s.match(/(\d+(?:\.\d+)?) ?bpm/)) || (m = s.match(/\btempo (?:to|at) (\d{2,3})\b(?!%)/))) { await O.ensureBeats(); if (!P.S.beat) throw new Error('I couldn’t find the current tempo. Try a percentage, like “slow it to 90%”.'); f = +m[1] / P.S.beat.bpm; if (f > 1.6) f /= 2; else if (f < 0.62) f *= 2; }
    else if ((m = s.match(/(\d+(?:\.\d+)?) ?x\b/))) f = +m[1]; else if (/\bhalf (the )?(speed|time)\b/.test(s)) f = 0.5; else if (/\bdouble (the )?(speed|time)|twice as fast\b/.test(s)) f = 2;
    else if (p) f = /\b(to|at) \d+%/.test(s) && p > 0.45 || p > 0.6 && !/\bby\b/.test(s) ? p : slow ? 1 - p : 1 + p;
    else if (!SLOW.test(s) && !FAST.test(s)) throw new Ask('Faster or slower?', [{ label: 'A little slower', say: 'slow it down a little' }, { label: 'Slower', say: 'slow it down 10%' }, { label: 'A little faster', say: 'speed it up a little' }, { label: 'Faster', say: 'speed it up 10%' }], t => `${/%|bpm/.test(t) ? 'change the speed to ' : ''}${t}`);
    else f = slow ? sz < 1 ? 0.96 : sz > 1 ? 0.85 : 0.92 : sz < 1 ? 1.04 : sz > 1 ? 1.15 : 1.08;
    f = 1 + (f - 1) * x.k; const vin = /\b(chipmunk|vinyl|like a record|pitch too)\b/.test(s);
    return each(c, 'all', (a, b) => O.tempo(a, b, f, vin));
  },
  reverb: async c => /\b(echo(e?y)?|echoes|delay)\b/.test(c.s) ? each(/\bat the end\b/.test(c.s) ? { ...c, s: 'last T0', times: [{ t: 4, k: 'dur' }] } : c, 'all', (a, b) => O.echo(a, b, O.period() / (/\bfast|quick\b/.test(c.s) ? 2 : 1), size(c.s) > 1 ? 0.6 : 0.42, 0.2 * size(c.s) + 0.18)) : each(c, 'all', (a, b) => O.reverb(a, b, /\b(small|room|little|tight)\b/.test(c.s) ? 'room' : /\b(huge|big|cathedral|church|epic)\b/.test(c.s) ? 'cathedral' : 'hall', [0.18, 0.32, 0.5][size(c.s) < 1 ? 0 : size(c.s) > 1 ? 2 : 1])),
  punch: async c => each(c, 'all', (a, b) => O.compress(a, b, size(c.s) > 1 ? 0.85 : 0.55)),
  tone: async c => { const k = toneIn(c.s); return each(/T\d|S\d|middle|half|select|first|last/.test(c.s) ? c : { ...c, s: '' }, 'all', (a, b) => O.eqPreset(a, b, k)); },
  volume: async (c, x) => {
    const s = c.s, down = QUIET.test(s) && !/\btoo quiet\b/.test(s), sz = size(s), p = pct(s); let db, m;
    if (!down && !LOUD.test(s) && !p && !/\d ?db/.test(s)) throw new Ask('Louder or quieter?', [{ label: 'Louder', say: 'make it louder' }, { label: 'Quieter', say: 'make it quieter' }, { label: 'Same volume as my other songs', say: 'match the loudness' }]);
    if ((m = s.match(/(\d+(?:\.\d+)?) ?(?:db|decibels?)/))) db = +m[1]; else if (p) db = /\bto \d+%/.test(s) ? Math.abs(D.gainToDb(p)) : Math.abs(D.gainToDb(down ? Math.max(0.05, 1 - p) : 1 + p)); else if (/\b(twice|half|double)\b/.test(s)) db = 9; else db = [2, 4, 8][sz < 1 ? 0 : sz > 1 ? 2 : 1];
    db *= x.k; return each(c, 'all', (a, b) => O.gainDb(a, b, down ? -db : db));
  },
  delete: async (c, x) => {
    let p = range(c, 'ask'), note = '';
    if (!p && /\b(talking|speaking|speech|announcer|announcement|dialogue|intro|skit)\b/.test(c.s)) { const i = P.S.sections.find(s => s.type === 'intro'); p = { r: [[0, i ? i.b : introLen()]], vague: true }; }
    if (!p && c.times.length === 1 && c.times[0].k === 'clock') throw new Ask(`From ${fmt(c.times[0].t)} to where?`, [{ label: `Everything after ${fmt(c.times[0].t)}`, say: `remove everything after ${fmt(c.times[0].t)}` }, { label: `Everything before ${fmt(c.times[0].t)}`, say: `remove everything before ${fmt(c.times[0].t)}` }], t => `remove ${fmt(c.times[0].t)} to ${t}`);
    if (!p && hasSel()) p = { r: [[P.sel.a, P.sel.b]], from: 'sel' };
    if (!p) throw askWhere(c, 'Which part should I take out?', 'remove');
    const vague = p.vague || c.secs.some(z => !z.named); if (vague) note = '. That’s my best guess at where that part is';
    const rs = p.r.slice().sort((a, b) => b[0] - a[0]), out = [], names = rs.map(z => O.where(...z)).reverse(); for (const [a, b] of rs) out.unshift(await O.smartDelete(a, b));
    if (p.from === 'sel') P.sel = { a: 0, b: 0 }; void x;
    return { msg: (out.length > 1 ? `Removed ${O.list(names)}. The song is now ${fmt(P.end())}` : out[0]) + note, choices: O.lastCuts.length ? [{ label: 'Hear the join', at: Math.max(0, O.lastCuts[0] - 4) }] : [{ label: 'Hear the start', at: 0 }] };
  },
  move: async () => { throw new Error('I can’t rearrange parts by typing yet. You can do it by hand: select the part, press Ctrl+X, click where it should go, and press Ctrl+V.'); },
  polish: async (c, x) => { if (x.polished) return { msg: 'Already polished.', nochange: true }; x.polished = true; return O.polish(x.didLength ? { keepLength: true, noFade: true } : { noFade: x.L.noFade }); }
};
const LABEL = { length: 'Finding the best place to cut', fade: 'Fading', ending: 'Fixing the ending', tempo: 'Changing the speed', pitch: 'Changing the key', volume: 'Adjusting the volume', polish: 'Checking volume, tone and edges', countin: 'Adding the counts', sfx: 'Adding the sound', vocals: 'Taking out the vocals (this takes a moment)', mix: 'Blending your songs', ramp: 'Changing the speed gradually', recut: 'Looking for a different cut', sections: 'Listening to the song', bpm: 'Finding the beat', delete: 'Joining it on the beat', repeat: 'Repeating it on the beat', level: 'Evening out the volume', loudness: 'Matching the volume' };

// "a little more", "too much", "again", "the other way", "do the same to the chorus"
const again = () => runClause(M.clause, X);
let X = null;
const REPEATABLE = new Set(['tempo', 'pitch', 'volume', 'fade', 'tone', 'reverb', 'vocals', 'punch', 'sfx', 'level', 'censor', 'ramp', 'swell']);
function followUp(s, act) {
  if (!M.act) return null;
  if (/^(a (little|bit|tad|touch|tiny bit) )?(more|further)( please| than that)?$|^(even|a lot|way|much|some) more$|^(not enough|keep going|more of that|still not enough|do (it|that) (more|again)|again|(once|one|1) more( time)?|same again|still too (fast|slow|loud|quiet|high|low|long))$/.test(s)) return 'more';
  if (/^(that's |that was |it's |now it's |now that's |way |a (little|bit) )*(too much|too (far|strong|extreme))\b|^(a (little|bit) |much |way )?less( than that)?$|^not (that|so|as) much$|^(tone|dial) it (down|back)$/.test(s)) return 'less';
  if (/\b(other way|opposite|wrong way|other direction)\b/.test(s)) return 'flip';
  if (/^(now |and )?(do )?(the )?(same|that|it)( thing)? (to|for|on|at|with)\b/.test(s)) return 'same';
  if (/\binstead\b|^(no|nope|actually|sorry|i meant|i mean|make (it|that)|try|maybe|how about|what about|or)[ ,]/.test(s) && (!act || ['length', 'volume', 'play', 'asklen'].includes(act))) return 'swap';
  return null;
}
async function followRun(kind, c, raw) {
  const onTop = M.entry && P.history.stack[P.history.idx] === M.entry, back = () => { if (onTop) { const i = P.history.stack.indexOf(M.before); if (i >= 0) { P.jump(i); return true; } } return false; };
  const num = /(\d+:\d\d(?:\.\d+)?|\d+(?:\.\d+)?(?:%| ?(?:seconds|minutes|beats|semitones?|bpm|db))?)/;
  const amt = ['tempo', 'pitch', 'volume'].includes(M.act), sc = k => { X.k = k; return runText(M.clause); };
  if (kind === 'more' && amt) return sc(/little|bit|tad|touch/.test(c.s) ? 0.5 : /lot|way|much/.test(c.s) ? 1.6 : 1);
  if (kind === 'less' && amt) { const k = M.k || 1; return back() ? sc(k * 0.5) : null; }
  if (kind === 'more') { if (M.act === 'length') throw new Ask(`It’s ${fmt(P.end())} now. How long should it be?`, [], t => `cut to ${t}`); return REPEATABLE.has(M.act) ? runText(/little|bit|tad|touch/.test(c.s) && !/\d/.test(M.clause) ? M.clause.replace(/\b(a lot|much|way|really)\b/, '') + ' a little' : M.clause) : null; }
  if (kind === 'less') { if (!back()) return null; const p = M.clause.match(/(\d+(?:\.\d+)?)(%| db| semitones?)/); return runText(p ? M.clause.replace(p[0], (+p[1] > 50 && p[2] === '%' ? (100 + +p[1]) / 2 : Math.max(1, Math.round(+p[1] / 2))) + p[2]) : /little|bit/.test(M.clause) ? M.clause : M.clause.replace(/\b(a lot|much|way|really|very)\b/g, '') + ' a little'); }
  if (kind === 'flip') { back(); const f = { slow: 'speed', slower: 'faster', down: 'up', up: 'down', louder: 'quieter', quieter: 'louder', raise: 'lower', lower: 'raise', higher: 'lower', faster: 'slower', speed: 'slow' }; const t = M.clause.replace(/\b(slow|slower|down|up|louder|quieter|raise|lower|higher|faster|speed)\b/g, w => f[w]); return t !== M.clause ? runText(t) : null; }
  if (kind === 'same') { const place = raw.replace(/^(now |and )?(do )?(the )?(same|that|it)( thing)? (to|for|on|at|with)\s*/, ''); return runText(M.clause.replace(/\b(it|the (song|music|\w+)|this)\b/, '').replace(PLACE_RE, '').replace(/\s+/g, ' ') + ' ' + place); }
  if (kind === 'swap') {
    const rest = raw.replace(/^(no|nope|actually|sorry|i meant|i mean|make (it|that)|try|maybe|how about|what about|or|do)[ ,]+/g, '').replace(/^(make (it|that)|do|try)\s+/, '').replace(/\binstead\b/, '').trim(), n = rest.match(num), o = M.clause.match(num);
    if (n && o && rest.replace(num, '').trim().split(' ').length < 3) { back(); return runText(M.clause.replace(num, n[1])); }
    const x = mark(rest); if ((x.secs.length || x.times.length) && !AI.classify({ ...x, raw: rest }) && M.clause) { back(); return runText(PLACE_RE.test(M.clause) ? M.clause.replace(PLACE_RE, rest) : M.clause + ' ' + rest); }
  }
  return null;
}
async function runText(t) { return runClause(t, X); }
async function runClause(raw, x) {
  const c = { ...mark(raw), raw }, act = AI.classify(c);
  if (!act) return null;
  if (P.hasAudio() && (c.secs.length || c.times.some(t => t.k === 'beats') || /\bbeat|chorus|part\b/.test(c.s))) { x.ui.progress && x.ui.progress('Listening to the song…'); await O.ensureBeats(); Object.assign(c, mark(raw)); }
  if (LABEL[act] && x.ui.progress) x.ui.progress(LABEL[act] + '…');
  const r = await DO[act](c, x), res = typeof r === 'string' ? { msg: r } : r;
  return { ...res, act, clause: raw };
}

// ---------- 6. When nothing matched: closest known request ----------
const SAY = { length: 'cut to 2:30', fade: 'fade out the last 5 seconds', delete: 'remove the intro', tempo: 'slow it down a little', volume: 'make it louder', loudness: 'match the loudness', level: 'even out the volume', polish: 'make it sound good', countin: 'add a 5 6 7 8', sfx: 'add a whoosh at 1:05', vocals: 'remove the vocals', censor: 'bleep 1:02 to 1:03', repeat: 'repeat the chorus', loop: 'loop the chorus', silence_add: 'add 2 seconds of silence at the start', silence_trim: 'trim the silence', mix: 'mix the songs together', tone: 'more bass', reverb: 'add echo', pitch: 'raise the key 2 semitones', undo: 'undo', export: 'export as mp3', practice: 'practice speed 80%', ending: 'give it a clean ending', recut: 'try a different cut', crop: 'keep only the chorus', endat: 'end the song at 2:15', startat: 'start at the chorus', ramp: 'slow down gradually at the end', swell: 'get gradually louder at the end', reverse: 'play the last 4 counts backwards', sections: 'what are the parts of the song', bpm: 'what is the bpm', play: 'play from the beginning', marker: 'add a marker here' };
AI.nearest = s => AI.similar(s).filter(x => SAY[x.act]).slice(0, 4).map(x => ({ say: SAY[x.act], s: x.v }));

// ---------- 7. The conversation ----------
const act1 = r => AI.classify({ ...mark(r), raw: r });
/* Turn one message into an ordered list of steps, linking phrases that belong together */
AI.plan = function (norm) {
  const lim = limits(norm), whole = prep(lim.s); let list = AI.split(whole);
  if (!list.length && (lim.L.keepKey || lim.L.noFade || lim.L.keep.length)) list = [norm];
  if (list.length > 1 && act1(list[0]) === 'howto') return { list: [whole], L: lim.L };
  if (list.length > 1) {
    const info = list.map(raw => ({ raw, act: /^(there('s| is| are)|i (can )?hear|it has|it's got) /.test(raw) ? null : act1(raw), c: mark(raw) })), out = [];
    for (let i = 0; i < info.length; i++) {
      const x = info[i], nx = info[i + 1], pv = out[out.length - 1], hasPlace = y => y.c.times.length || y.c.secs.length || /\b(beginning|start|end|ending|middle)\b/.test(y.c.s);
      if (!nx || x.act === 'undo') { /* keep */ }
      // "there is dead space at the end, remove it" / "he swears at 1:34, mute it"
      else if (hasPlace(x) && /^\w+( \w+){0,2} (it|that|this|them)( up| down| out| off)?$/.test(nx.raw) && (!x.act || !hasPlace(nx) && (x.act === nx.act || ['volume', 'tempo', 'asklen', 'ending', 'chat'].includes(x.act) || nx.act === 'polish')) && !(new RegExp(`^(${VERB})\\b`).test(x.raw) && x.act)) {
        if (nx.act === 'polish' && x.act && /^(fix|clean|smooth it|improve)/.test(nx.raw)) { out.push(x); i++; continue; }
        const tail = nx.raw.replace(/\b(it|that|this|them)\b/, 'it') + ' ' + x.raw.replace(/^(there('s| is| are)|i (hear|see|can hear))\s*(a |an |some )?/, ''); const place = x.raw.match(PLACE_RE);
        info[i + 1] = { raw: x.act && place ? nx.raw.replace(/\b(it|that|this|them)\b/, place[0]) : tail, act: null }; info[i + 1].act = act1(info[i + 1].raw); info[i + 1].c = mark(info[i + 1].raw); continue;
      }
      // the first half is only the reason ("i can barely hear it, turn it up")
      else if (!x.act && nx.act && (!new RegExp(`^(${VERB})\\b`).test(x.raw) || /\bit\b/.test(nx.raw))) continue;
      else if (x.act === 'asklen' && info.some(y => y.act === 'length') || x.act === 'chat') continue;
      if (pv && x.act === 'asklen' && info.some(y => y.act === 'length')) continue;
      if (pv && pv.act === 'mix' && ['tempo', 'loudness', 'fade'].includes(x.act)) { pv.raw += ' and ' + x.raw.replace(/^match (it|the)?/, 'match the').replace('match the the', 'match the'); continue; }
      if (pv && !x.act && !/\d|smooth|good|nice/.test(x.raw) && /\b(it|that|this)\b/.test(x.raw) && x.raw.split(' ').length < 7) continue;                  // "…make it work for that"
      if (pv && x.act === 'chat') continue;
      if (pv && pv.act === x.act && ['tempo', 'volume', 'polish', 'pitch', 'ending', 'recut'].includes(x.act) && !x.c.secs.length && !(/\d/.test(x.raw) && /\d/.test(pv.raw))) { if (/\d/.test(x.raw) && !/\d/.test(pv.raw)) pv.raw = x.raw; continue; }
      if (pv && x.act === 'polish' && ['tone', 'level', 'ending', 'recut'].includes(pv.act)) continue;                        // "it sounds muddy, fix it"
      out.push(x);
    }
    list = out.map(x => x.raw); if (!list.length) list = [norm];
  }
  // polish goes near the end, then exporting, then playing
  const rank = r => { const a = act1(r); return a === 'export' || a === 'save' ? 3 : a === 'play' ? 4 : a === 'polish' ? 2 : 1; };
  if (list.length > 1 && !list.some(r => /undo/.test(r))) list = list.map((r, i) => [r, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(z => z[0]);
  return { list, L: lim.L };
};
AI.mk = mark;
AI.parse = prompt => AI.plan(AI.normalize(prompt)).list.map(raw => ({ raw, act: act1(raw) })); // for testing
function prep(s) {
  // phrases that must stay in one piece
  s = s.replace(/\b(?:it's |this is |the song is |song is )?(?:too long|too short)[,.;]? (?:and |so |but )?(?:it |i |we |this )?(?:needs? to be|need it|has to be|should be|must be|make it|to|get it to|cut it to|can't be over) (?=\d)/g, 'cut to ');
  s = s.replace(/\bmake it (?:longer|shorter)[,.]? (?:like|to|about|maybe|so it's|around) (?=\d)/g, 'make it ');
  s = s.replace(/\b((?:some|certain|a few|3) (?:parts?|spots?|sections?|of it)[^.]*?\bloud\b[^.]*?\bquiet\b|(?:some|certain|a few|3) (?:parts?|spots?|sections?|of it)[^.]*?\bquiet\b[^.]*?\bloud\b|the quiet (?:part|bit|spot)s?\b[^.]*\bloud\b|the loud (?:part|bit|spot)s?\b[^.]*\bquiet\b)[^.]*/g, 'even out the loud and quiet parts');
  s = s.replace(/\b(start|begin|come in)(s|ing)? (it |off |out )*(soft|quiet|gentl?|slow)(ly|y|er)? (and|then|and then) (get|build|grow|go)(s|ing)?( \w+)? (louder|up|loud|bigger)\b/g, 'fade in');
  s = s.replace(/\bfades? (?:to|at|on) (?:the )?(?:beginning|start) and (?:the )?end(?:ing)?\b/g, 'fade in and out').replace(/\bfade (?:the )?(?:beginning|start|intro) and (?:the )?end(?:ing)?\b/g, 'fade in and out').replace(/\bput fades on (?:both|each) ends?\b/g, 'fade in and out');
  s = s.replace(/\bthere(?:'s| is| are) (a |an |some )?(bad|swear|curse|cuss|explicit)( words?)? (?:at|around|near) (\d+:\d+(?:\.\d+)?)[^.]*/g, 'mute the bad word at $4').replace(/\b(?:between|from) (\d+:\d+) and (\d+:\d+)/g, '$1 to $2');
  return s;
}
AI.run = async function (prompt, ui) {
  const norm0 = AI.normalize(prompt), steps = [], x = { ui, after: [], rawText: prompt, L: { keep: [] }, k: 1, cl: [] }; X = x;
  let changed = false, choices = null, listen = null, whole = false, cuts = false;
  if (!norm0) return { steps: [{ ok: false, text: 'Tell me what you’d like to do with the song.' }], changed };
  // answer to a question I just asked?
  let norm = norm0; const pend = M.pending; M.pending = null;
  if (pend && pend.opts && pend.opts.length) {
    const o = pend.opts, m = norm0.match(/^(?:the |number |option |#)*(first|1st|second|2nd|third|3rd|fourth|4th|last|\d)(?: one| option)?$/), i = m ? m[1] === 'last' ? o.length - 1 : (ORD[m[1]] || +m[1]) - 1 : o.findIndex(z => z.label.toLowerCase().replace(/ \d+:.*/, '') === norm0.replace(/^the /, ''));
    if (i >= 0 && o[i] && o[i].say) norm = AI.normalize(o[i].say);
  }
  if (norm === norm0 && pend && pend.fill) { const c = mark(norm0), a = AI.classify({ ...c, raw: norm0 }); if (/^(never ?mind|cancel|no|nothing|forget it)/.test(norm0)) return { steps: [{ ok: true, text: 'No problem.' }], changed }; if (!a || (['length', 'startat', 'play', 'asklen', 'sections'].includes(a) || (c.secs.length || c.times.length) && !REMOVE.test(c.s) && !ADD.test(c.s)) && c.s.split(' ').length < 7) norm = AI.normalize(pend.fill(norm0.replace(/^(at|from|to|about|around|the|it's|it is|make it|like) (?=\d)/, ''))); }
  const pl = AI.plan(norm); x.L = pl.L; const list = pl.list;
  const free = new Set(['help', 'undo', 'redo', 'chat', 'howto', 'orig']); let prev = null; const startEntry = P.history.stack[P.history.idx];
  for (const raw of list) {
    const c = { ...mark(raw), raw }, act = AI.classify(c);
    if (!P.hasAudio() && !free.has(act)) { steps.push({ ok: false, text: 'Open a song first: drag one in, or click Open. Then ask me again.' }); choices = [{ label: 'Open a song', open: true }]; break; }
    const before = JSON.stringify(P.S);
    try {
      let r = null; const f = followUp(c.s, act);
      if (f) r = await followRun(f, c, raw);
      if (!r && act) r = await runClause(raw, x);
      if (!r && prev && (c.times.length || c.secs.length || /\b(end|ending|beginning|start|middle)\b/.test(c.s))) r = await runClause(prev.replace(PLACE_RE, '').replace(/\b(at|from|in|on|to)?( the)? (beginning|start|end|ending|middle)\b|\bat \d+:\d+(\.\d+)?/g, '').trim() + ' ' + raw, x);
      if (!r) {
        AI.miss(prompt); const shown = list.length === 1 ? prompt.trim().slice(0, 80) : raw, n = AI.nearest(raw).filter(z => z.s > 0.14).slice(0, 3);
        steps.push({ ok: false, unknown: true, text: n.length ? `I’m not sure what you mean by “${shown}”. Did you mean one of these?` : `I didn’t follow “${shown}”. Try saying what to do and where, like “fade out the last 5 seconds” or “make the chorus louder”.` });
        if (n.length) choices = (choices || []).concat(n.map(z => ({ label: z.say, say: z.say }))); continue;
      }
      if (r.help || r.howto != null) { steps.push({ ok: true, help: !!r.help, howto: r.howto, text: '' }); choices = r.choices || choices; continue; }
      steps.push({ ok: true, text: r.msg.replace(/\.$/, '') + '.', intent: r.act });
      if (r.choices) choices = r.choices; if (r.listen != null) listen = r.listen; if (r.whole) whole = true; if (r.fit) cuts = true;
      if (!r.nochange) { changed = true; prev = raw; if (r.act === 'recut') { /* keeps its own list */ } else if (r.act !== 'length') x.cl.push(r.clause || raw); M.act = r.act; M.clause = r.clause || raw; M.k = x.k; x.k = 1; } else if (r.soft) x.soft = true; else if (r.jumped) { M.entry = null; }
    } catch (e) {
      if (!e.ask) console.error(e);
      if (JSON.stringify(P.S) !== before) P.S = JSON.parse(before); // never leave a half-finished change behind
      steps.push({ ok: false, ask: !!e.ask, text: e.message || String(e), intent: act });
      if (e.ask) { M.pending = { fill: e.fill, opts: e.opts }; choices = e.opts; break; }
    }
  }
  if (changed) { P.commit('Assistant: ' + (prompt.length > 46 ? prompt.slice(0, 44) + '…' : prompt)); M.entry = P.history.stack[P.history.idx]; M.entry.cl = x.cl; const i = P.history.idx; M.before = i > 0 ? P.history.stack[i - 1] : startEntry; if (cuts && O.fit) { O.fit.after = M.entry; O.fit.L = x.L; } }
  if (whole) choices = [{ label: 'Do it to the whole song', whole: M.clause }].concat(choices || []);
  if (!choices && listen != null && changed) choices = [{ label: 'Hear it', at: listen }];
  for (const f of x.after) { try { await f(); } catch (e) { console.error(e); } }
  return { steps, changed, choices };
};
// remember phrases that didn't work so they can be shared and taught
AI.miss = function (t) { try { const a = JSON.parse(localStorage.getItem('wavly.misses') || '[]'); a.push({ t, d: new Date().toISOString().slice(0, 10) }); localStorage.setItem('wavly.misses', JSON.stringify(a.slice(-100))); } catch (e) { /* ignore */ } };
AI.misses = () => { try { return JSON.parse(localStorage.getItem('wavly.misses') || '[]'); } catch (e) { return []; } };
AI.examples = [
  ['Length', ['Cut to 2:30 and make it sound good', 'Cut to 2:15 but keep the ending', 'Take 20 seconds off', 'Try a different cut']],
  ['Parts of the song', ['Remove the second verse', 'Repeat the last chorus', 'Start at the chorus', 'What are the parts of the song?']],
  ['Beginning and end', ['Add a 5 6 7 8', 'Fade out the last 8 counts', 'The ending is too abrupt', 'Add 2 seconds of silence at the start']],
  ['Speed and key', ['Slow it down a little', 'Make it 120 bpm', 'Slow down gradually at the end', 'Practice speed 80%']],
  ['Volume and sound', ['Make the chorus louder', 'Even out the volume', 'More bass', 'I can’t hear the words very well']],
  ['Extras', ['Add a whoosh at 1:05', 'Bleep 1:02 to 1:03', 'Remove the vocals', 'Mix the songs together', 'Loop the chorus']]
];
window.AI = AI;
})();
