/* Wavly — UI controller */
(function () {
'use strict';
const P = window.Project, O = window.Ops, A = window.Analysis, D = window.DSP, J = window.Jobs, AI = window.AI, T = window.Timeline;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const fmt = O.fmt;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UI = {};
window.UI = UI;
UI.esc = esc;

// ---------- Settings ----------
const DEFAULTS = { lufs: -14, countStyle: 'voice', censor: 'mute', autoBeats: true, snap: false, counts: true, exportFormat: 'mp3', kbps: 256, tourDone: false, tips: true, zoom: 1, updates: true };
let S = {};
try { S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('wavly.settings') || '{}')); } catch (e) { S = { ...DEFAULTS }; }
const saveSettings = () => { try { localStorage.setItem('wavly.settings', JSON.stringify(S)); } catch (e) { /* ignore */ } };
O.settings.lufs = S.lufs; O.settings.countStyle = S.countStyle; O.settings.censor = S.censor;
UI.settings = S;
const applyZoom = () => { if (window.native && window.native.setZoom) window.native.setZoom(+S.zoom || 1); };

// ---------- Small helpers ----------
function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); const n = t.content.firstElementChild; applyIcons(n.parentNode || n); return n; }
UI.el = el;
function toast(msg, err) {
  const t = el(`<div class="toast ${err ? 'err' : ''}">${icon(err ? 'warn' : 'check')}<span>${esc(msg)}</span></div>`);
  $('#toasts').appendChild(t);
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, err ? 6000 : 3800);
}
UI.toast = toast;
let busyCount = 0;
function busy(msg) { busyCount++; $('#busyMsg').textContent = msg || 'Working…'; $('#busy').hidden = false; }
function unbusy() { busyCount = Math.max(0, busyCount - 1); if (!busyCount) $('#busy').hidden = true; }
UI.busy = busy; UI.unbusy = unbusy;
P.on(w => { if (typeof w === 'string' && w.startsWith('busy:')) { const m = w.slice(5); if (m) busy(m); else unbusy(); } });

// Tooltips
let tipTimer = null;
document.addEventListener('mouseover', e => {
  const t = e.target.closest('[data-tip]');
  clearTimeout(tipTimer); $('#tip').hidden = true;
  if (!t || !S.tips) return;
  tipTimer = setTimeout(() => {
    const tip = $('#tip'); tip.textContent = t.dataset.tip; tip.hidden = false;
    const r = t.getBoundingClientRect(), tr = tip.getBoundingClientRect();
    let x = r.left + r.width / 2 - tr.width / 2, y = r.bottom + 8;
    if (y + tr.height > innerHeight - 6) y = r.top - tr.height - 8;
    x = Math.max(6, Math.min(innerWidth - tr.width - 6, x));
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }, 450);
});
document.addEventListener('mousedown', () => { clearTimeout(tipTimer); $('#tip').hidden = true; });

// Menus
function openMenu(m, items, x, y) {
  m.innerHTML = '';
  for (const it of items) {
    if (it === '-') { m.appendChild(document.createElement('hr')); continue; }
    const b = el(`<button ${it.disabled ? 'disabled' : ''}>${it.icon ? icon(it.icon) : '<span style="width:16px"></span>'}<span>${esc(it.label)}</span>${it.key ? `<span class="k">${it.key}</span>` : ''}</button>`);
    b.addEventListener('click', () => { closeMenus(); it.run(); });
    m.appendChild(b);
  }
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
}
function closeMenus() { $('#menu').hidden = true; $('#ctxmenu').hidden = true; }
document.addEventListener('mousedown', e => { if (!e.target.closest('.menu')) closeMenus(); });

// ---------- Modal dialogs ----------
// fields: {key,label,type:'number'|'range'|'select'|'seg'|'check'|'text'|'time'|'html', value, min,max,step, options:[[v,l]], hint, unit, show:(vals)=>bool}
function modal({ title, desc, fields = [], ok = 'Apply', cancel = 'Cancel', wide = false, body = null, onOpen = null, danger = false }) {
  return new Promise(resolve => {
    const back = el(`<div class="modal-back"><div class="modal ${wide ? 'wide' : ''}"><div class="modal-h"><h3>${esc(title)}</h3><button class="icon-btn" data-x>${icon('x')}</button></div>${desc ? `<p class="modal-desc">${desc}</p>` : ''}<div class="modal-b"></div><div class="modal-f">${cancel ? `<button class="btn ghost" data-c>${esc(cancel)}</button>` : ''}${ok ? `<button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(ok)}</button>` : ''}</div></div></div>`);
    const b = $('.modal-b', back);
    const vals = {};
    const refreshVis = () => fields.forEach(f => { if (f.show && f._el) f._el.style.display = f.show(vals) ? '' : 'none'; });
    for (const f of fields) {
      vals[f.key] = f.value;
      let w;
      if (f.type === 'html') { w = el(`<div class="field">${f.html}</div>`); }
      else if (f.type === 'range') {
        w = el(`<div class="field"><label>${esc(f.label)} <output></output></label><input type="range" min="${f.min}" max="${f.max}" step="${f.step || 1}" value="${f.value}">${f.hint ? `<div class="hint">${f.hint}</div>` : ''}</div>`);
        const inp = $('input', w), out = $('output', w);
        const upd = () => { vals[f.key] = +inp.value; out.textContent = f.format ? f.format(+inp.value) : inp.value + (f.unit || ''); inp.style.setProperty('--p', ((inp.value - f.min) / (f.max - f.min) * 100) + '%'); refreshVis(); };
        inp.addEventListener('input', upd); upd();
      } else if (f.type === 'select') {
        w = el(`<div class="field"><label>${esc(f.label)}</label><select>${f.options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(f.value) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${f.hint ? `<div class="hint">${f.hint}</div>` : ''}</div>`);
        $('select', w).addEventListener('change', e => { vals[f.key] = e.target.value; refreshVis(); });
      } else if (f.type === 'seg') {
        w = el(`<div class="field"><label>${esc(f.label)}</label><div class="seg">${f.options.map(([v, l]) => `<button data-v="${esc(v)}" class="${String(v) === String(f.value) ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>${f.hint ? `<div class="hint">${f.hint}</div>` : ''}</div>`);
        $$('button', w).forEach(btn => btn.addEventListener('click', () => { $$('button', w).forEach(x => x.classList.remove('on')); btn.classList.add('on'); vals[f.key] = btn.dataset.v; refreshVis(); }));
      } else if (f.type === 'check') {
        w = el(`<label class="check"><input type="checkbox" ${f.value ? 'checked' : ''}> ${esc(f.label)}</label>`);
        $('input', w).addEventListener('change', e => { vals[f.key] = e.target.checked; refreshVis(); });
      } else if (f.type === 'time') {
        w = el(`<div class="field"><label>${esc(f.label)}</label><input type="text" value="${fmt(f.value)}" placeholder="m:ss">${f.hint ? `<div class="hint">${f.hint}</div>` : ''}</div>`);
        $('input', w).addEventListener('input', e => { vals[f.key] = parseTime(e.target.value); });
      } else {
        w = el(`<div class="field"><label>${esc(f.label)}</label><input type="${f.type === 'number' ? 'number' : 'text'}" value="${esc(f.value ?? '')}" ${f.min != null ? `min="${f.min}"` : ''} ${f.max != null ? `max="${f.max}"` : ''} ${f.step ? `step="${f.step}"` : ''} placeholder="${esc(f.placeholder || '')}">${f.hint ? `<div class="hint">${f.hint}</div>` : ''}</div>`);
        $('input', w).addEventListener('input', e => { vals[f.key] = f.type === 'number' ? +e.target.value : e.target.value; });
      }
      f._el = w; b.appendChild(w);
    }
    if (body) b.appendChild(body);
    refreshVis();
    const close = v => { back.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && ok) { e.preventDefault(); e.stopPropagation(); close(vals); } };
    document.addEventListener('keydown', key, true);
    $('[data-x]', back).onclick = () => close(null);
    if ($('[data-c]', back)) $('[data-c]', back).onclick = () => close(null);
    if ($('[data-ok]', back)) $('[data-ok]', back).onclick = () => close(vals);
    back.addEventListener('mousedown', e => { if (e.target === back) close(null); });
    $('#modalRoot').appendChild(back);
    applyIcons(back);
    if (onOpen) onOpen(back, close, vals);
    const first = $('input[type=text], input[type=number]', back); if (first) { first.focus(); first.select(); }
  });
}
UI.modal = modal;
UI.confirm = (title, desc, ok = 'OK', danger = false) => modal({ title, desc, ok, danger }).then(v => !!v);
function parseTime(s) {
  s = String(s).trim();
  let m = s.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/); if (m) return +m[1] * 60 + +m[2];
  m = s.match(/^(\d+(?:\.\d+)?)\s*s?$/); if (m) return +m[1];
  m = s.match(/^(\d)\.(\d\d)$/); if (m) return +m[1] * 60 + +m[2];
  return NaN;
}
UI.parseTime = parseTime;

// ---------- Running operations ----------
let running = false;
UI.isRunning = () => running;
async function run(label, fn, opts = {}) {
  if (running) { toast('Hang on — still working on the last change.', true); return; }
  running = true;
  const wasPlaying = P.isPlaying(), pos = P.position();
  if (wasPlaying) P.stop(true);
  if (!opts.noBusy) busy(opts.busy || label + '…');
  const endBefore = P.end();
  await sleep(30);
  let result;
  try {
    result = await fn();
    const msg = result && result.msg != null ? result.msg : result;
    if (opts.commit !== false && !(result && result.nochange)) P.commit(label, opts);
    if (msg && !opts.quiet) toast(msg);
  } catch (e) {
    console.error(e);
    toast(e.message || String(e), true);
    result = null;
    // roll back any partial change so the project always matches History
    try { P.S = JSON.parse(P.history.stack[P.history.idx].state); } catch (e2) { /* ignore */ }
  } finally {
    if (!opts.noBusy) unbusy();
    running = false;
    refreshAll();
    if (P.hasAudio() && endBefore > 0 && Math.abs(P.end() - endBefore) > endBefore * 0.08) T.fit();
    scheduleBeats();
    if (wasPlaying && P.hasAudio()) P.play(Math.min(pos, Math.max(0, P.end() - 0.1)));
  }
  return result;
}
UI.run = run;

// Beat detection in the background
let beatTimer = null;
const layout = () => P.S.tracks.map(t => t.clips.map(c => c.buf + c.start.toFixed(3) + c.dur.toFixed(3)).join()).join('|');
function scheduleBeats() { // quietly find the counts and sections, then draw them
  if (!S.autoBeats) return;
  clearTimeout(beatTimer);
  beatTimer = setTimeout(async () => {
    if (P.S.beat || !P.hasAudio() || running) return;
    const key = layout(), entry = P.history.stack[P.history.idx];
    $('#bpmVal').textContent = '…';
    try {
      await O.listen();
      if (layout() !== key) { P.S.beat = null; P.S.sections = P.S.sections.filter(x => x.user); return scheduleBeats(); } // it was edited meanwhile: listen again
      if (P.history.stack[P.history.idx] === entry && !running) entry.state = JSON.stringify(P.S);
    } catch (e) { console.warn(e); }
    refreshBpm(); T.invalidate();
  }, 150);
}
UI.scheduleBeats = scheduleBeats;

// ---------- File I/O ----------
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg|opus|webm|wma|aiff?|mp4)$/i;
async function pickFiles(opts) {
  if (window.native) {
    const list = await window.native.openDialog(opts);
    return list.map(f => ({ name: f.name, path: f.path, read: async () => { const u = await window.native.readFile(f.path); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); } }));
  }
  return new Promise(resolve => {
    const inp = $('#fileInput');
    inp.multiple = !!opts.multi;
    inp.onchange = () => { resolve(Array.from(inp.files).map(f => ({ name: f.name, path: '', read: () => f.arrayBuffer() }))); inp.value = ''; };
    inp.click();
  });
}
UI.pickFiles = pickFiles;
async function saveBytes(bytes, name, filters) {
  if (window.native) {
    const p = await window.native.saveDialog({ defaultName: name, filters });
    if (!p) return null;
    await window.native.writeFile(p, bytes);
    return p;
  }
  const url = URL.createObjectURL(new Blob([bytes]));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return name;
}
UI.saveBytes = saveBytes;
let projectPath = null;
async function openFiles(files) {
  if (!files.length) return;
  const proj = files.find(f => /\.wavly$/i.test(f.name));
  if (proj) {
    if (P.dirty && !(await UI.confirm('Open project?', 'Your current changes haven’t been saved. Open anyway?', 'Open'))) return;
    busy('Opening project…');
    try { await P.deserialize(new Uint8Array(await proj.read())); projectPath = proj.path || null; $('#projName').value = P.S.name; T.fit(); toast(`Opened “${proj.name}”`); }
    catch (e) { toast(e.message, true); }
    unbusy(); refreshAll(); scheduleBeats();
    return;
  }
  const audio = files.filter(f => AUDIO_EXT.test(f.name) || !/\.\w+$/.test(f.name));
  if (!audio.length) { toast('That file type isn’t supported. Try MP3, WAV, M4A, FLAC or OGG.', true); return; }
  const wasEmpty = !P.hasAudio();
  await run(audio.length > 1 ? `Add ${audio.length} songs` : 'Add song', async () => {
    const msgs = [];
    for (const f of audio) {
      busy(`Loading “${f.name}”…`);
      try {
        const ab = await f.read();
        const buf = await P.decode(ab);
        msgs.push(O.importBuffer(buf, f.name.replace(/\.[^.]+$/, '')));
      } catch (e) { console.error(e); toast(`Couldn’t read “${f.name}” — the file may be damaged or protected.`, true); }
      finally { unbusy(); }
    }
    if (!msgs.length) throw new Error('No songs were added.');
    if (wasEmpty) { P.S.name = audio[0].name.replace(/\.[^.]+$/, ''); }
    return msgs.join(' · ');
  }, { busy: 'Loading…', imp: true });
  T.resize(); T.fit();
  $('#projName').value = P.S.name;
  const songs = P.S.tracks.filter(t => t.kind === 'audio' && t.clips.length).length;
  if (songs > 1) say(`I put your ${songs} songs one after another. Want me to blend them into one routine?`, [{ label: 'Blend them together', say: 'mix the songs together' }, { label: 'Blend and match the speed', say: 'mix the songs together and match the tempo' }]);
}
UI.openFiles = openFiles;
async function openDialog() { openFiles(await pickFiles({ audio: true, project: true, multi: true, title: 'Open songs or a Wavly project' })); }
async function addSongDialog() { openFiles(await pickFiles({ audio: true, multi: true, title: 'Add songs after this one' })); }
async function saveProject(as) {
  if (!P.S.tracks.length) { toast('Nothing to save yet.', true); return; }
  busy('Saving project…');
  try {
    const bytes = await P.serialize();
    let path = projectPath;
    if (as || !path || !window.native) {
      path = await saveBytes(bytes, (P.S.name || 'Untitled') + '.wavly', [{ name: 'Wavly Project', extensions: ['wavly'] }]);
    } else await window.native.writeFile(path, bytes);
    if (path) { projectPath = window.native ? path : null; P.setDirty(false); if (window.native && window.native.autosaveClear) window.native.autosaveClear(); toast('Project saved'); refreshDirty(); }
  } catch (e) { toast('Couldn’t save: ' + e.message, true); }
  unbusy();
}
UI.saveProject = saveProject;
// ---------- Safety net: a copy is kept in the background in case the computer shuts down ----------
let autoKey = '', autoBusy = false;
async function autosave() {
  if (!window.native || !window.native.autosave || !P.dirty || autoBusy || running || P.isPlaying() || !P.hasAudio()) return;
  const key = (P.history.stack[P.history.idx] || {}).time; if (key === autoKey) return;
  autoBusy = true; try { await window.native.autosave(await P.serialize()); autoKey = key; } catch (e) { console.warn(e); } autoBusy = false;
}
setInterval(autosave, 45000);
async function offerRecovery() {
  if (!window.native || !window.native.autosaveRead) return;
  const info = await window.native.autosaveRead(false); if (!info) return;
  say(`Welcome back. Wavly closed before “${info.name}” was saved. Want to pick up where you left off?`, [
    { label: 'Yes, open it', fn: async () => { busy('Opening your work…'); try { await P.deserialize(new Uint8Array(await window.native.autosaveRead(true))); P.setDirty(true); T.resize(); T.fit(); refreshAll(); scheduleBeats(); toast('Your work is back'); } catch (e) { toast('That copy couldn’t be opened.', true); } unbusy(); } },
    { label: 'No thanks', quiet: true, fn: b => { window.native.autosaveClear(); b.closest('.choices').classList.add('used'); } }]);
}
async function checkUpdate() {
  if (!S.updates || !window.native || !window.native.checkUpdate) return;
  const u = await window.native.checkUpdate(); if (!u) return;
  const b = el(`<div id="update"><span>Wavly ${esc(u.version)} is ready.</span><button class="btn sm primary">Download it</button><button class="icon-btn" aria-label="Close">${icon('x')}</button></div>`);
  document.body.appendChild(b); $('.primary', b).onclick = () => { window.native.openExternal(u.url); b.remove(); toast('When it finishes downloading, open it to update. Your settings stay the same.'); }; $('.icon-btn', b).onclick = () => b.remove();
}
if (window.native && window.native.onSaveAndQuit) window.native.onSaveAndQuit(async () => { await saveProject(false); if (!P.dirty) window.native.quit(); });
async function newProject() {
  if (P.dirty && !(await UI.confirm('Start a new project?', 'Your current changes haven’t been saved.', 'Start new', true))) return;
  P.newProject(); projectPath = null; $('#projName').value = 'Untitled'; refreshAll();
}
async function exportDialog(opts = {}) {
  if (!P.hasAudio()) { toast('Open a song first.', true); return; }
  const hasSel = P.sel.b - P.sel.a > 0.05;
  const v = await modal({
    title: 'Export song', desc: 'Save a copy you can play anywhere — phones, speakers, competition submissions.', ok: 'Export',
    fields: [
      { key: 'format', label: 'Format', type: 'seg', value: opts.format || S.exportFormat, options: [['mp3', 'MP3 (smaller)'], ['wav', 'WAV (best quality)']] },
      { key: 'kbps', label: 'MP3 quality', type: 'select', value: S.kbps, options: [[128, '128 kbps — small'], [192, '192 kbps — good'], [256, '256 kbps — great (recommended)'], [320, '320 kbps — maximum']], show: v => v.format === 'mp3' },
      { key: 'bits', label: 'WAV bit depth', type: 'select', value: 16, options: [[16, '16-bit (CD quality)'], [24, '24-bit (studio)']], show: v => v.format === 'wav' },
      ...(hasSel ? [{ key: 'what', label: 'What to export', type: 'seg', value: 'all', options: [['all', 'Whole song'], ['sel', `Selection (${fmt(P.sel.b - P.sel.a)})`]] }] : []),
      { key: 'loud', label: 'Match the volume of my other songs', type: 'check', value: false },
      { key: 'title', label: 'Title', type: 'text', value: P.S.name || '' },
      { key: 'artist', label: 'Artist (optional)', type: 'text', value: '' },
      { key: 'album', label: 'Album / show (optional)', type: 'text', value: '' }
    ]
  });
  if (!v) return;
  S.exportFormat = v.format; S.kbps = +v.kbps || S.kbps; saveSettings();
  busy('Rendering…');
  try {
    const [a, b] = v.what === 'sel' ? [P.sel.a, P.sel.b] : [0, P.end()];
    let buf = await P.renderMix(a, b);
    if (v.loud) buf = await J.dsp('normalizeLoudness', buf, S.lufs);
    else if (D.peak(buf) > 1) buf = D.limit(buf, -0.3);
    let bytes;
    const tags = { title: v.title, artist: v.artist, album: v.album };
    if (v.format === 'wav') bytes = await J.dsp('encodeWav', buf, +v.bits || 16, tags);
    else { busy('Making your MP3…'); try { bytes = await J.dsp('encodeMp3', buf, +v.kbps || 256, tags); } finally { unbusy(); } }
    const name = (v.title || P.S.name || 'Wavly export').replace(/[\\/:*?"<>|]/g, '') + '.' + v.format;
    const path = await saveBytes(bytes, name, [{ name: v.format.toUpperCase(), extensions: [v.format] }]);
    if (path) toast(`Exported ${fmt(b - a)} to ${path.split(/[\\/]/).pop()}`);
  } catch (e) { console.error(e); toast('Export failed: ' + e.message, true); }
  unbusy();
}
UI.exportDialog = exportDialog;

async function batchDialog() {
  const list = el('<div><div class="file-list" id="bList"><div><span class="muted">No songs chosen yet</span></div></div><div style="display:flex;gap:8px;margin-top:8px"><button class="btn sm" id="bPick">' + icon('plus') + 'Choose songs…</button></div><div class="progress" style="margin-top:12px"><div id="bProg"></div></div></div>');
  let files = [];
  const v = await modal({
    title: 'Batch: fix many songs at once', wide: true, ok: 'Choose output folder & start',
    desc: 'Make all your recital music play at the same volume, trim silent starts and ends, and convert formats — in one go. Your originals are never changed.',
    fields: [
      { key: 'loud', label: 'Make them all the same volume', type: 'check', value: true },
      { key: 'trim', label: 'Trim silence at the start and end', type: 'check', value: true },
      { key: 'format', label: 'Save as', type: 'seg', value: 'mp3', options: [['mp3', 'MP3'], ['wav', 'WAV']] }
    ],
    body: list,
    onOpen: (back) => {
      $('#bPick', back).onclick = async () => {
        files = await pickFiles({ audio: true, multi: true, title: 'Choose songs' });
        $('#bList', back).innerHTML = files.map((f, i) => `<div data-i="${i}"><span>${esc(f.name)}</span><span class="muted">waiting</span></div>`).join('') || '<div><span class="muted">No songs chosen</span></div>';
      };
    }
  });
  if (!v || !files.length) { if (v) toast('Choose some songs first.', true); return; }
  let folder = null;
  if (window.native) { folder = await window.native.folderDialog(); if (!folder) return; }
  busy('Processing songs…');
  let ok = 0;
  for (let i = 0; i < files.length; i++) {
    $('#busyMsg').textContent = `Processing ${i + 1} of ${files.length}: ${files[i].name}`;
    try {
      let buf = await P.decode(await files[i].read());
      if (v.trim) { const r = D.findAudible(buf, -50); if (r) buf = D.slice(buf, Math.max(0, r.start - 0.02), Math.min(buf.duration, r.end + 0.15)); }
      if (v.loud) buf = await J.dsp('normalizeLoudness', buf, S.lufs);
      const base = files[i].name.replace(/\.[^.]+$/, '');
      const bytes = v.format === 'wav' ? await J.dsp('encodeWav', buf, 16, { title: base }) : await J.dsp('encodeMp3', buf, S.kbps, { title: base });
      const name = `${base} (Wavly).${v.format}`;
      if (window.native) await window.native.writeFile(await window.native.joinPath(folder, name), bytes);
      else await saveBytes(bytes, name);
      ok++;
    } catch (e) { console.error(e); toast(`Couldn’t process ${files[i].name}`, true); }
  }
  unbusy();
  toast(`Done — ${ok} of ${files.length} songs saved${folder ? ' to ' + folder.split(/[\\/]/).pop() : ''}`);
}

async function settingsDialog() {
  const v = await modal({
    title: 'Settings', ok: 'Save',
    fields: [
      { key: 'lufs', label: 'Standard loudness', type: 'select', value: S.lufs, options: [[-16, 'Gentle (−16 LUFS)'], [-14, 'Standard (−14 LUFS) — recommended'], [-12, 'Loud (−12 LUFS)'], [-10, 'Very loud (−10 LUFS) — competitions']], hint: 'Used by “Match loudness”, “make it sound good”, and export.' },
      { key: 'countStyle', label: 'Count-in sound', type: 'seg', value: S.countStyle, options: [['voice', 'Spoken voice'], ['clap', 'Claps'], ['click', 'Clicks']] },
      { key: 'censor', label: 'Cleaning bad words', type: 'seg', value: S.censor, options: [['mute', 'Mute'], ['bleep', 'Bleep'], ['reverse', 'Reverse']] },
      { key: 'zoom', label: 'Size of text and buttons', type: 'seg', value: S.zoom, options: [[0.9, 'Small'], [1, 'Normal'], [1.15, 'Large'], [1.3, 'Extra large']] },
      { key: 'autoBeats', label: 'Find the beat and 8-counts automatically', type: 'check', value: S.autoBeats },
      { key: 'tips', label: 'Show tips when hovering over buttons', type: 'check', value: S.tips },
      { key: 'updates', label: 'Tell me when a new version of Wavly is out (needs internet)', type: 'check', value: S.updates }
    ]
  });
  if (!v) return;
  Object.assign(S, { lufs: +v.lufs, countStyle: v.countStyle, censor: v.censor, autoBeats: v.autoBeats, tips: v.tips, updates: v.updates, zoom: +v.zoom });
  O.settings.lufs = S.lufs; O.settings.countStyle = S.countStyle; O.settings.censor = S.censor;
  saveSettings(); applyZoom(); toast('Settings saved');
}
async function aboutDialog() {
  const ver = window.native ? await window.native.version() : 'web';
  modal({ title: 'About Wavly', ok: 'Close', cancel: null, desc: `<b>Wavly ${esc(ver)}</b> — the music editor made for dance studios.<br><br>Everything runs on this computer: no account, no internet needed, no subscription. Your songs never leave your PC.` });
}

// ---------- Effects panel ----------
function targetRange() { return P.selOrAll(); }
function targetDesc() {
  const [a, b] = targetRange();
  const whole = P.sel.b - P.sel.a <= 0.01;
  const tr = P.targets.length ? `${P.targets.length} selected track${P.targets.length > 1 ? 's' : ''}` : 'all tracks';
  return whole ? `<b>Whole song</b> (${fmt(b - a)}) · ${tr}` : `<b>Selection ${fmt(a)}–${fmt(b)}</b> (${fmt(b - a)}) · ${tr}`;
}
const FX = [
  { group: 'Length & time', items: [
    { id: 'fit', icon: 'clock', name: 'Fit to length', sub: 'Smart cut on the beat', wide: true },
    { id: 'tempo', icon: 'gauge', name: 'Change speed', sub: 'Keeps the key' },
    { id: 'pitch', icon: 'music', name: 'Change key', sub: 'Keeps the speed' },
    { id: 'ramp', icon: 'bolt', name: 'Speed ramp', sub: 'Gradual slow/speed' },
    { id: 'reverse', icon: 'loop', name: 'Reverse', sub: 'Play backwards' }
  ] },
  { group: 'Volume', items: [
    { id: 'fadein', icon: 'fadeIn', name: 'Fade in', sub: 'Smooth start' },
    { id: 'fadeout', icon: 'fadeOut', name: 'Fade out', sub: 'Smooth ending' },
    { id: 'gain', icon: 'volume', name: 'Louder / quieter', sub: 'Adjust volume' },
    { id: 'loud', icon: 'sliders', name: 'Match loudness', sub: 'Same volume as others' },
    { id: 'level', icon: 'env', name: 'Even it out', sub: 'Quiet parts up, loud down' },
    { id: 'ending', icon: 'stop', name: 'Clean ending', sub: 'Finish on a strong beat' },
    { id: 'polish', icon: 'spark', name: 'Make it sound good', sub: 'Trim, smooth & level', wide: true }
  ] },
  { group: 'Dance tools', items: [
    { id: 'countin', icon: 'headphones', name: 'Count-in', sub: '“5, 6, 7, 8”' },
    { id: 'repeat', icon: 'copy', name: 'Repeat section', sub: 'Make it longer' },
    { id: 'silence', icon: 'pause', name: 'Insert pause', sub: 'Add silence' },
    { id: 'trim', icon: 'crop', name: 'Trim silence', sub: 'Start & end' },
    { id: 'vocals', icon: 'user', name: 'Remove vocals', sub: 'Karaoke-style' },
    { id: 'censor', icon: 'x', name: 'Clean a word', sub: 'Mute / bleep' },
    { id: 'loop', icon: 'loop', name: 'Practice loop', sub: 'Repeat while playing' },
    { id: 'mix', icon: 'list', name: 'Mix builder', sub: 'Join songs together' }
  ] },
  { group: 'Tone & space', items: [
    { id: 'eqp', icon: 'speaker', name: 'Sound presets', sub: 'Bass, small speakers…' },
    { id: 'eq5', icon: 'sliders', name: 'Equalizer', sub: '5-band' },
    { id: 'reverb', icon: 'wave', name: 'Reverb', sub: 'Room / hall' },
    { id: 'echo', icon: 'history', name: 'Echo', sub: 'Repeats on the beat' },
    { id: 'compress', icon: 'bolt', name: 'Compressor', sub: 'Punchier, even' }
  ] },
  { group: 'Many songs', items: [
    { id: 'batch', icon: 'folder', name: 'Batch fix & convert', sub: 'Level & convert a folder of songs', wide: true }
  ] }
];
function renderFx() {
  const root = $('#fxList');
  root.innerHTML = `<div class="fx-target" id="fxTarget"></div>` + FX.map(g => `<div class="fx-group"><h4>${g.group}</h4><div class="fx-grid">${g.items.map(i => `<button class="fx-btn ${i.wide ? 'wide' : ''}" data-fx="${i.id}">${icon(i.icon)}<span>${i.name}<small>${i.sub}</small></span></button>`).join('')}</div></div>`).join('') +
    `<div class="fx-group"><h4>Sound effects — added at the playhead</h4><div class="sfx-grid">${Object.entries(D.SFX).map(([k, s]) => `<button class="sfx-btn" data-sfx="${k}" data-tip="Click to add at the playhead · right-click to preview">${s.label}<small>${s.sec}s</small></button>`).join('')}</div></div>`;
  $$('[data-fx]', root).forEach(b => b.addEventListener('click', () => doFx(b.dataset.fx)));
  $$('[data-sfx]', root).forEach(b => {
    b.addEventListener('click', () => { if (!P.hasAudio()) return toast('Open a song first.', true); run(`Add ${D.SFX[b.dataset.sfx].label}`, () => O.sfx(b.dataset.sfx, P.playhead)); });
    b.addEventListener('contextmenu', async e => { e.preventDefault(); const buf = await D.makeSfx(b.dataset.sfx); const ctx = P.ensureCtx(); const s = ctx.createBufferSource(); s.buffer = buf; s.connect(P.pb.master); s.start(); });
  });
  refreshFxTarget();
}
function refreshFxTarget() { const t = $('#fxTarget'); if (t) t.innerHTML = 'Applies to: ' + targetDesc(); const a = $('#appliesTo'); if (a) a.innerHTML = P.hasAudio() ? 'Applies to: ' + targetDesc() : ''; }
async function doFx(id) {
  if (id === 'batch') return batchDialog();
  if (!P.hasAudio()) return toast('Open a song first.', true);
  const [a, b] = targetRange();
  const hasSel = P.sel.b - P.sel.a > 0.01;
  let v;
  switch (id) {
    case 'fit': {
      v = await modal({ title: 'Fit to length', desc: `The song is <b>${fmt(P.end())}</b>. Wavly finds matching 8-counts and cuts (or repeats) whole phrases on the beat so it sounds like it was meant to be that long.`, ok: 'Fit', fields: [
        { key: 't', label: 'Target length (m:ss)', type: 'time', value: Math.min(P.end(), 150), hint: 'Competition limits are usually 2:30–3:00 for solos and 3:00–3:30 for groups — check your rules.' },
        { key: 'method', label: 'How', type: 'seg', value: 'smart', options: [['smart', 'Smart cut on the beat'], ['fade', 'Fade out at the time'], ['hard', 'Hard stop']] },
        { key: 'polish', label: 'Also make it sound good (even loudness, clean edges)', type: 'check', value: true }
      ] });
      if (!v) return;
      if (!isFinite(v.t) || v.t < 3) return toast('Type a length like 2:25', true);
      return run(`Fit to ${fmt(v.t)}`, async () => {
        const q = await O.fitLength(v.t, { style: v.method === 'smart' ? null : v.method }); let m = q.msg || q;
        if (v.polish) { const z = await O.polish({ noFade: true, keepLength: true }); if (!z.nochange) m += '. ' + z; }
        return m;
      }, { busy: 'Finding the best musical cut points…' });
    }
    case 'tempo':
      v = await modal({ title: 'Change speed', desc: `Applies to ${targetDesc()}.`, fields: [
        { key: 'p', label: 'Speed', type: 'range', min: 50, max: 150, step: 1, value: 100, unit: '%', hint: P.S.beat ? `Currently ${Math.round(P.S.beat.bpm)} BPM` : '' , format: x => `${x}%${P.S.beat ? ` · ${Math.round(P.S.beat.bpm * x / 100)} BPM` : ''}` },
        { key: 'key', label: 'Keep the same key (recommended)', type: 'check', value: true }
      ] });
      if (!v || +v.p === 100) return;
      return run(`Speed ${v.p}%`, () => O.tempo(a, b, v.p / 100, !v.key), { busy: 'Changing speed…' });
    case 'pitch':
      v = await modal({ title: 'Change key', desc: `Applies to ${targetDesc()}.`, fields: [{ key: 's', label: 'Semitones', type: 'range', min: -6, max: 6, step: 1, value: 0, format: x => (x > 0 ? '+' : '') + x }] });
      if (!v || !+v.s) return;
      return run(`Key ${v.s > 0 ? '+' : ''}${v.s}`, () => O.pitch(a, b, +v.s), { busy: 'Changing key…' });
    case 'ramp':
      v = await modal({ title: 'Speed ramp', desc: `Gradually changes speed across ${targetDesc()} — great for dramatic endings.`, fields: [{ key: 'to', label: 'End at speed', type: 'range', min: 50, max: 150, value: 75, unit: '%' }] });
      if (!v) return;
      return run('Speed ramp', () => O.ramp(a, b, 1, v.to / 100), { busy: 'Ramping…' });
    case 'reverse': return run('Reverse', () => O.reverse(a, b));
    case 'fadein':
      v = await modal({ title: 'Fade in', fields: [
        ...(hasSel ? [] : [{ key: 'd', label: 'Length', type: 'range', min: 0.5, max: 15, step: 0.5, value: 2, unit: ' s' }]),
        { key: 'c', label: 'Shape', type: 'seg', value: 'smooth', options: [['smooth', 'Smooth'], ['linear', 'Even'], ['exp', 'Slow start'], ['s', 'S-curve']] }
      ] });
      if (!v) return;
      return run('Fade in', () => hasSel ? P.applyTargets(a, b, x => D.fade(x, b - a, 0, v.c), { xf: 0.003 }).then(() => `Faded in ${fmt(a)}–${fmt(b)}`) : O.fadeIn(0, Math.min(v.d, P.end()), v.c));
    case 'fadeout':
      v = await modal({ title: 'Fade out', fields: [
        ...(hasSel ? [] : [{ key: 'd', label: 'Length', type: 'range', min: 0.5, max: 20, step: 0.5, value: 4, unit: ' s' }]),
        { key: 'c', label: 'Shape', type: 'seg', value: 'smooth', options: [['smooth', 'Smooth'], ['linear', 'Even'], ['log', 'Fast drop'], ['s', 'S-curve']] },
        ...(hasSel ? [{ key: 'end', label: 'End the song after the fade (remove everything after)', type: 'check', value: P.sel.b < P.end() - 0.2 }] : [])
      ] });
      if (!v) return;
      return run('Fade out', () => hasSel && !v.end ? P.applyTargets(a, b, x => D.fade(x, 0, b - a, v.c), { xf: 0.003 }).then(() => `Faded ${fmt(a)}–${fmt(b)} down to silence`) : hasSel ? O.fadeOut(a, b, v.c) : O.fadeOut(Math.max(0, P.end() - v.d), P.end(), v.c));
    case 'gain':
      v = await modal({ title: 'Louder / quieter', desc: `Applies to ${targetDesc()}.`, fields: [{ key: 'db', label: 'Change', type: 'range', min: -18, max: 12, step: 0.5, value: 3, format: x => (x > 0 ? '+' : '') + x + ' dB' }], ok: 'Apply' });
      if (!v || !+v.db) return;
      return run(`Volume ${v.db > 0 ? '+' : ''}${v.db} dB`, () => O.gainDb(a, b, +v.db));
    case 'loud': return run('Match loudness', () => O.normalize('loudness', hasSel ? a : null, hasSel ? b : null), { busy: 'Measuring loudness…' });
    case 'level': return run('Even out volume', () => O.level(a, b), { busy: 'Evening out the volume…' });
    case 'ending': return run('Clean ending', () => O.smoothEnding(), { busy: 'Finding the last strong beat…' });
    case 'polish': return run('Make it sound good', () => O.polish(), { busy: 'Polishing…' });
    case 'countin':
      v = await modal({ title: 'Add a count-in', desc: 'Adds counts before the music starts, right on the song’s beat, so dancers know exactly when to go.', fields: [
        { key: 'style', label: 'Sound', type: 'seg', value: S.countStyle, options: [['voice', 'Spoken “5, 6, 7, 8”'], ['clap', 'Claps'], ['click', 'Clicks']] },
        { key: 'beats', label: 'Length', type: 'seg', value: '4', options: [['4', '5-6-7-8 (half)'], ['8', '1 through 8 (full)']] }
      ] });
      if (!v) return;
      return run('Count-in', () => O.countIn(v.style, v.beats === '8' ? 'full' : 4), { busy: 'Adding count-in…' });
    case 'repeat':
      if (!hasSel) return toast('First drag across the part you want to repeat.', true);
      v = await modal({ title: 'Repeat section', desc: `Repeats ${fmt(a)}–${fmt(b)} right after itself.`, fields: [{ key: 'n', label: 'Extra copies', type: 'range', min: 1, max: 8, value: 1 }] });
      if (!v) return;
      return run('Repeat section', () => O.repeat(a, b, +v.n));
    case 'silence':
      v = await modal({ title: 'Insert pause', desc: `Inserts silence at the playhead (${fmt(P.playhead)}).`, fields: [{ key: 'd', label: 'Length', type: 'range', min: 0.25, max: 20, step: 0.25, value: 2, unit: ' s' }] });
      if (!v) return;
      return run('Insert pause', () => O.insertSilence(P.playhead, +v.d));
    case 'trim': return run('Trim silence', () => O.trimSilence());
    case 'vocals':
      v = await modal({ title: 'Remove vocals', desc: 'Finds the singer in the middle of the stereo picture and takes them out, while keeping the bass, drums and everything on the sides. Works best on studio recordings; some songs keep a faint vocal.', fields: [{ key: 's', label: 'Strength', type: 'range', min: 30, max: 100, value: 100, unit: '%' }] });
      if (!v) return;
      return run('Remove vocals', () => O.vocalReduce(a, b, v.s / 100), { busy: 'Reducing vocals…' });
    case 'censor':
      if (!hasSel) return toast('Drag across the word on the timeline first (zoom in to find it), then choose Clean a word.', true);
      v = await modal({ title: 'Clean a word', desc: `Cleans ${fmt(a)}–${fmt(b)}.`, fields: [{ key: 'm', label: 'How', type: 'seg', value: S.censor, options: [['mute', 'Mute'], ['bleep', 'Bleep'], ['reverse', 'Reverse']] }] });
      if (!v) return;
      return run('Clean a word', () => O.censor(a, b, v.m));
    case 'loop':
      if (!hasSel) return toast('Drag across the part you want to practice first.', true);
      return run('Practice loop', async () => O.setLoop(a, b));
    case 'mix': return mixDialog();
    case 'eqp':
      v = await modal({ title: 'Sound presets', desc: `Applies to ${targetDesc()}.`, fields: [{ key: 'p', label: 'Preset', type: 'select', value: 'small speakers', options: Object.keys(D.EQ_PRESETS).map(k => [k, k[0].toUpperCase() + k.slice(1)]) }] });
      if (!v) return;
      return run(`EQ: ${v.p}`, () => O.eqPreset(a, b, v.p));
    case 'eq5': {
      const bands = ['60', '250', '1k', '4k', '12k'];
      const body = el(`<div class="eq-bands">${bands.map((f, i) => `<div class="eq-band"><output>0</output><input type="range" min="-12" max="12" step="0.5" value="0" data-i="${i}"><span>${f} Hz</span></div>`).join('')}</div>`);
      const gains = [0, 0, 0, 0, 0];
      $$('input', body).forEach(inp => inp.addEventListener('input', () => { gains[+inp.dataset.i] = +inp.value; inp.previousElementSibling.textContent = (inp.value > 0 ? '+' : '') + inp.value; }));
      v = await modal({ title: 'Equalizer', desc: `Applies to ${targetDesc()}. Boost or cut bass (left) through treble (right).`, body });
      if (!v || gains.every(g => !g)) return;
      return run('Equalizer', () => O.eq5(a, b, gains));
    }
    case 'reverb':
      v = await modal({ title: 'Reverb', fields: [
        { key: 'size', label: 'Space', type: 'seg', value: 'hall', options: [['room', 'Room'], ['hall', 'Hall'], ['cathedral', 'Cathedral']] },
        { key: 'mix', label: 'Amount', type: 'range', min: 5, max: 70, value: 30, unit: '%' }
      ] });
      if (!v) return;
      return run('Reverb', () => O.reverb(a, b, v.size, v.mix / 100), { busy: 'Adding reverb…' });
    case 'echo':
      v = await modal({ title: 'Echo', fields: [
        { key: 'beat', label: 'Timing', type: 'seg', value: P.S.beat ? 'half' : 'ms', options: [['half', 'Half beat'], ['beat', 'Every beat'], ['ms', 'Custom']] },
        { key: 'ms', label: 'Delay', type: 'range', min: 60, max: 1000, step: 10, value: 350, unit: ' ms', show: x => x.beat === 'ms' },
        { key: 'fb', label: 'Repeats', type: 'range', min: 0, max: 80, value: 40, unit: '%' },
        { key: 'mix', label: 'Amount', type: 'range', min: 5, max: 80, value: 35, unit: '%' }
      ] });
      if (!v) return;
      { const per = P.S.beat ? P.S.beat.period : 0.5; const d = v.beat === 'half' ? per / 2 : v.beat === 'beat' ? per : v.ms / 1000;
        return run('Echo', () => O.echo(a, b, d, v.fb / 100, v.mix / 100)); }
    case 'compress':
      v = await modal({ title: 'Compressor', desc: 'Evens out loud and quiet moments so the music sounds fuller and punchier.', fields: [{ key: 'amt', label: 'Amount', type: 'range', min: 10, max: 100, value: 55, unit: '%' }] });
      if (!v) return;
      return run('Compressor', () => O.compress(a, b, v.amt / 100), { busy: 'Compressing…' });
  }
}
async function mixDialog() {
  const tracks = P.S.tracks.filter(t => t.clips.length && t.kind === 'audio');
  if (tracks.length < 2) return toast('Add at least two songs first (Add song, or drag several songs in).', true);
  const order = tracks.map(t => t.id);
  const body = el('<div class="file-list" id="mixOrder"></div>');
  const draw = () => {
    body.innerHTML = order.map((id, i) => { const t = P.track(id); return `<div><span><b>${i + 1}.</b> ${esc(t.name)} <span class="muted">${fmt(P.trackEnd(t))}</span></span><span><button class="icon-btn" data-u="${i}">${icon('up')}</button><button class="icon-btn" data-d="${i}">${icon('down')}</button></span></div>`; }).join('');
    $$('[data-u]', body).forEach(b => b.onclick = () => { const i = +b.dataset.u; if (i > 0) { [order[i - 1], order[i]] = [order[i], order[i - 1]]; draw(); } });
    $$('[data-d]', body).forEach(b => b.onclick = () => { const i = +b.dataset.d; if (i < order.length - 1) { [order[i + 1], order[i]] = [order[i], order[i + 1]]; draw(); } });
  };
  draw();
  const v = await modal({ title: 'Mix builder', wide: true, ok: 'Build mix', desc: 'Joins your songs into one routine, in this order, with smooth crossfades. Wavly trims silence between them and can match their tempos.', body, fields: [
    { key: 'xf', label: 'Crossfade', type: 'range', min: 0, max: 10, step: 0.5, value: 3, unit: ' s' },
    { key: 'bm', label: 'Match every song to the first song’s tempo (beat-match)', type: 'check', value: false }
  ] });
  if (!v) return;
  return run('Build mix', () => O.mixTracks(order, Math.max(0.05, +v.xf), v.bm), { busy: 'Building your mix…' });
}

// ---------- Assistant ----------
const chat = () => $('#chat');
function addMsg(html, cls) { const m = el(`<div class="msg ${cls}">${html}</div>`); chat().appendChild(m); chat().scrollTop = chat().scrollHeight; return m; }
const BOT = '<div class="bot-av"><img src="assets/logo.svg" alt=""></div>';
function welcome() {
  const m = addMsg(`${BOT}<div class="bot-body"><div class="welcome-card"><h3>Tell me what you need, in your own words.</h3><p>I can cut a song to length, fix endings, add counts, change the speed, blend songs and more. Typos are fine, and if I’m not sure what you mean, I’ll ask.</p></div></div>`, 'bot');
  choicesFor($('.bot-body', m), ['Cut to 2:30 and make it sound good', 'Add a 5 6 7 8', 'The ending is too abrupt', 'What are the parts of the song?'].map(x => ({ label: x, fill: x })));
}
// buttons under a reply
function choicesFor(body, list, quiet) {
  if (!list || !list.length) return;
  const w = el('<div class="choices"></div>');
  for (const c of list) {
    const b = el(`<button class="choice ${quiet || c.quiet ? 'quiet' : ''} ${c.at != null ? 'keep' : ''}">${c.at != null ? icon('play') : ''}<span>${esc(c.label)}</span></button>`);
    b.onclick = async () => {
      if (c.at != null) { P.play(c.at); return; }
      if (c.open) return openDialog(); if (c.fn) return c.fn(b);
      if (c.fill) { $('#prompt').value = c.fill; $('#prompt').focus(); autoGrow(); return; }
      if (running) return; w.classList.add('used');
      if (c.whole) { const e = AI.memory.entry; if (e && P.history.stack[P.history.idx] === e) P.undo(); P.sel = { a: 0, b: 0 }; refreshAll(); return ask(c.whole, 'Do it to the whole song'); }
      ask(c.say, c.label);
    };
    w.appendChild(b);
  }
  body.appendChild(w); chat().scrollTop = chat().scrollHeight;
}
function say(text, choices) { const m = addMsg(`${BOT}<div class="bot-body"><p>${esc(text)}</p></div>`, 'bot'); choicesFor($('.bot-body', m), choices); switchTab('assistant'); }
function bindTry(root) { $$('[data-try]', root).forEach(s => s.onclick = () => { $('#prompt').value = s.dataset.try; $('#prompt').focus(); autoGrow(); }); }
function renderChips() {
  const ex = ['Cut to 2:30', 'Add a 5 6 7 8', 'Fade out the end', 'Make it sound good', 'Slow it down a little', 'Loop the chorus', 'Undo'];
  $('#chips').innerHTML = ex.map(e => `<button class="chip">${esc(e)}</button>`).join('');
  $$('#chips .chip').forEach(c => c.onclick = () => { if (/2:30/.test(c.textContent)) { $('#prompt').value = c.textContent; $('#prompt').focus(); $('#prompt').setSelectionRange(7, 11); autoGrow(); } else ask(c.textContent); });
}
function autoGrow() { const p = $('#prompt'); p.style.height = 'auto'; p.style.height = Math.min(140, p.scrollHeight) + 'px'; }
const assistantUI = {
  play: (from) => P.play(from),
  stop: () => P.stop(),
  exportDialog: (o) => exportDialog(o),
  saveProject: () => saveProject(false),
  setCounts: (on) => { T.opts.counts = on; S.counts = on; saveSettings(); refreshToggles(); T.invalidate(); },
  setSpeed: (s) => { $('#speedSel').value = String(s); if ($('#speedSel').value !== String(s)) { const o = document.createElement('option'); o.value = String(s); o.textContent = Math.round(s * 100) + '%'; $('#speedSel').appendChild(o); $('#speedSel').value = String(s); } P.setSpeed(s); },
  progress: null
};
const said = []; let saidI = 0;
function sendPrompt() { const p = $('#prompt'), t = p.value.trim(); if (!t) return; if (running) return toast('One moment, I’m still working on the last change.', true); p.value = ''; autoGrow(); said.push(t); saidI = said.length; ask(t); }
async function ask(text, shown) {
  if (running) return toast('One moment, I’m still working on the last change.', true);
  switchTab('assistant');
  addMsg(esc(shown || text), 'user');
  const m = addMsg(`${BOT}<div class="bot-body"><div class="working"><div class="spinner"></div><span>Thinking…</span></div></div>`, 'bot'), body = $('.bot-body', m);
  running = true; $('#send').disabled = true;
  const wasPlaying = P.isPlaying(), pos = P.position(), before = P.history.stack[P.history.idx], endBefore = P.end();
  assistantUI.progress = msg => { const w = $('.working span', body); if (w) w.textContent = msg; };
  let started = false; const live = { ...assistantUI, play: f => { started = true; P.play(f); }, stop: () => { started = true; P.stop(); } };
  let res;
  try { await sleep(20); res = await AI.run(text, live); }
  catch (e) { console.error(e); res = { steps: [{ ok: false, text: 'Something went wrong with that one, so I left your song as it was.' }], changed: false }; }
  running = false; $('#send').disabled = false;
  const after = P.history.stack[P.history.idx], moved = after !== before;
  if (moved && !started && wasPlaying) P.stop(true);
  let html = '';
  if (res.steps.some(x => x.help)) html += `<p>Just type what you want. Tap any of these to try it:</p>${AI.examples.map(([h, l]) => `<div class="ex-h">${h}</div><div class="steps">${l.map(e => `<div class="step ok">${icon('spark')}<span class="try" data-try="${esc(e)}">${esc(e)}</span></div>`).join('')}</div>`).join('')}`;
  const how = res.steps.find(x => x.howto != null); if (how) html += howtoHtml(how.howto);
  const real = res.steps.filter(x => !x.help && x.howto == null);
  if (real.length) html += `<div class="steps">${real.map(x => `<div class="step ${x.ok ? 'ok' : x.ask || x.unknown ? 'ask' : 'err'}">${icon(x.ok ? 'check' : x.ask || x.unknown ? 'help' : 'warn')}<span>${esc(x.text)}</span></div>`).join('')}</div>`;
  body.innerHTML = html; bindTry(body);
  const ch = (res.choices || []).slice();
  if (res.changed) {
    if (!ch.some(c => c.at != null)) ch.unshift({ label: 'Play', at: 0 });
    ch.push({ label: 'Undo', quiet: true, fn: b => { if (P.history.stack[P.history.idx] !== after) return toast('You’ve made other changes since. The History tab can take you back further.', true); const i = P.history.stack.indexOf(before); if (i < 0) return; P.stop(); P.jump(i); b.disabled = true; b.lastElementChild.textContent = 'Undone'; refreshAll(); scheduleBeats(); } });
  }
  choicesFor(body, ch);
  if (moved && P.hasAudio() && Math.abs(P.end() - endBefore) > endBefore * 0.04) { T.resize(); T.fit(); }
  refreshAll(); scheduleBeats();
  if (moved && wasPlaying && !started && P.hasAudio()) P.play(Math.min(pos, Math.max(0, P.end() - 0.1)));
  chat().scrollTop = chat().scrollHeight;
}
UI.ask = ask;
function howtoHtml(q) { // pick the help topic that fits best
  const w = q.toLowerCase().match(/[a-z]{3,}/g) || [], sc = HELP.map(([t, b]) => { const h = (t + ' ' + t + ' ' + t + ' ' + b.replace(/<[^>]+>/g, ' ')).toLowerCase(); return w.reduce((n, x) => n + (/^(the|and|how|can|song|music|make|use)$/.test(x) ? 0 : (h.split(x.replace(/(ing|s|ed)$/, '')).length - 1)), 0); });
  const i = sc.indexOf(Math.max(...sc)); return sc[i] ? `<p><b>${HELP[i][0]}</b></p><div class="hb">${HELP[i][1]}</div>` : '<p>I don’t have a guide for that one, but you can tell me what you want and I’ll do it. The Help tab has short how-tos too.</p>';
}

// ---------- History ----------
function renderHistory() {
  const h = P.history;
  const t0 = h.stack[0] ? h.stack[0].time : Date.now();
  $('#histList').innerHTML = h.stack.map((e, i) => `<div class="hist-item ${i === h.idx ? 'cur' : ''} ${i > h.idx ? 'future' : ''}" data-i="${i}"><span class="n">${i}</span><span class="t">${esc(e.label)}</span><span class="tm">${new Date(e.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></div>`).reverse().join('') + `<p class="muted" style="padding:10px">Click any step to jump back to it. Nothing is lost — you can jump forward again until you make a new change.</p>`;
  void t0;
  if (P.history.idx > P.originalIndex()) { const b = el(`<button class="btn sm" style="width:100%;justify-content:center;margin-bottom:10px">${icon('undo')}Go back to the original song</button>`); b.onclick = () => { P.stop(); P.jump(P.originalIndex()); refreshAll(); scheduleBeats(); toast('Back to the original. Your edits are still listed here if you want them.'); }; $('#histList').prepend(b); }
  $$('#histList .hist-item').forEach(n => n.onclick = () => { P.stop(); P.jump(+n.dataset.i); refreshAll(); scheduleBeats(); });
}

// ---------- Help ----------
const HELP = [
  ['Open a song', '<ol><li>Click <b>Open</b> (or press <kbd>Ctrl</kbd>+<kbd>O</kbd>), or drag a song file onto Wavly.</li><li>To work with several songs, click <b>Add song</b> — each one gets its own track.</li></ol>'],
  ['Select part of a song', '<ul><li><b>Drag</b> across the waveform to select. Drag the teal edges to adjust.</li><li><b>Shift-click</b> to extend a selection. <b>Double-click</b> a clip to select all of it.</li><li>Click once to move the playhead and clear the selection.</li><li>Edits and effects apply to the selection — or the whole song if nothing is selected.</li><li>Click a track’s name area on the left to work on only that track.</li></ul>'],
  ['Make a competition cut (e.g. 2:30)', '<ol><li>Ask the Assistant: <span class="try" data-try="Cut to 2:30 and make it sound good">Cut to 2:30 and make it sound good</span></li><li>Or use <b>Effects → Fit to length</b>.</li></ol>Wavly finds two moments that match, takes out the music between them on the beat, and keeps the real ending. Press <b>Hear the cut</b> to check it, and <b>Try a different cut</b> if you don’t love it. You can also add rules: <span class="try" data-try="cut to 2:30 but keep the chorus">cut to 2:30 but keep the chorus</span>.'],
  ['Slow down for practice', '<ul><li><b>Practice speed</b> (bottom bar) plays slower or faster without changing the key, and doesn’t change the song.</li><li>To change the song itself: <b>Effects → Change speed</b>, or ask <span class="try" data-try="slow the song down 10%">slow the song down 10%</span>.</li><li>Loop a tricky part: select it and press <kbd>L</kbd>.</li></ul>'],
  ['Work with the chorus, verse and other parts', 'Wavly listens to each song and draws a map of its parts above the timeline. <ul><li><b>Click</b> a part to select it. <b>Double-click</b> to play it. <b>Right-click</b> to loop, repeat, remove or rename it.</li><li>In the Assistant, call parts by name: <span class="try" data-try="make the chorus louder">make the chorus louder</span>, <span class="try" data-try="remove the second verse">remove the second verse</span>.</li><li>These are its best guesses. If one is wrong, right-click it and pick the right name, or select a part and type “this is the chorus”.</li></ul>'],
  ['See the 8-counts', 'Wavly finds the beat automatically. Turn on <b>8-counts</b> to see 1–8 above the timeline (1s are teal). If count 1 is in the wrong place, right-click the right beat and choose <b>Count 1 is here</b>. Click the <b>BPM</b> number if it’s counting too fast, too slow, or should be in 6s for a waltz. Turn on <b>Snap</b> to make selections land on beats.'],
  ['Fade in or out', 'Select the part to fade and use <b>Effects → Fade in / Fade out</b>, or ask: <span class="try" data-try="fade out the last 8 counts">fade out the last 8 counts</span>.'],
  ['Add a “5, 6, 7, 8” count-in', '<b>Effects → Count-in</b>, or ask <span class="try" data-try="add a 5 6 7 8 count-in">add a 5 6 7 8 count-in</span>. The counts are placed on the song’s own beat, spoken by Windows’ built-in voice, as claps, or as clicks.'],
  ['Join songs into one routine', 'Add each song (<b>Add song</b>), then <b>Effects → Mix builder</b>. Pick the order and crossfade length, and optionally match their tempos. Or ask <span class="try" data-try="mix all the songs together with 3 second crossfades">mix all the songs together with 3 second crossfades</span>.'],
  ['Clean up a bad word', 'Zoom in (<kbd>Ctrl</kbd>+scroll), drag across the word, then <b>Effects → Clean a word</b>. Or ask <span class="try" data-try="bleep 1:02.4 to 1:03">bleep 1:02.4 to 1:03</span>.'],
  ['Remove vocals', '<b>Effects → Remove vocals</b>, or ask. It takes out the singer in the middle of the recording and keeps the bass, drums and sides. It works well on many studio songs; some keep a faint voice, and mono recordings can’t be separated.'],
  ['Add sound effects', 'Move the playhead where you want it and click an effect in <b>Effects → Sound effects</b> (right-click to preview). Or ask <span class="try" data-try="add a boom at 1:30">add a boom at 1:30</span>. Effects go on their own track so they’re easy to move.'],
  ['Record a voice-over', 'Place the playhead, then click the <b>microphone</b> in the bottom bar. The music plays while you record; click again to stop. Your recording appears on a Voice-over track.'],
  ['Draw volume changes', 'Turn on <b>Volume line</b>. Click a track to add points, drag them up or down, and double-click to remove one. Great for lowering music under a voice-over.'],
  ['Run a recital (Show Mode)', 'Switch to <b>Show Mode</b> at the top. Add your songs, type each class name, set the gap between songs, and press play. It moves to the next song automatically and shows a countdown. <b>Cue sheet</b> prints the running order.'],
  ['Export and share', '<b>Export</b> saves an MP3 (small, plays everywhere) or WAV (best quality). Tick <b>Match standard loudness</b> so every song in your show plays at the same volume.'],
  ['Undo anything', 'Press <kbd>Ctrl</kbd>+<kbd>Z</kbd>, or open the <b>History</b> tab and click any earlier step. Saving with <kbd>Ctrl</kbd>+<kbd>S</kbd> keeps your project, including every track, so you can keep editing later.'],
  ['Talk to the Assistant', '<ul><li>Say it your way. Typos are fine, and you can ask for several things at once.</li><li>Times: <b>2:25</b>, <b>two thirty</b>, <b>90 seconds</b>, <b>the last 8 counts</b>, <b>the second chorus</b>, <b>10 seconds before the end</b>.</li><li>Follow up like a conversation: <b>a little more</b>, <b>too much</b>, <b>do the same to the ending</b>, <b>make it 2:15 instead</b>, <b>try a different cut</b>, <b>undo that</b>.</li><li>Set rules: <b>but keep the ending</b>, <b>without changing the key</b>, <b>don’t fade it</b>.</li><li>If it isn’t sure, it asks and gives you buttons to tap.</li></ul>']
];
const KEYS = [['Play / pause', 'Space'], ['Back to start', 'Home'], ['Go to end', 'End'], ['Move playhead', '← →'], ['Undo / redo', 'Ctrl+Z / Ctrl+Y'], ['Cut / copy / paste', 'Ctrl+X / C / V'], ['Delete selection', 'Delete'], ['Split at playhead', 'S'], ['Loop selection', 'L'], ['Add marker', 'M'], ['Select all', 'Ctrl+A'], ['Zoom', 'Ctrl+scroll, + / −'], ['Talk to the Assistant', 'Ctrl+K'], ['Save project', 'Ctrl+S'], ['Export', 'Ctrl+E'], ['Open', 'Ctrl+O']];
function renderHelp() {
  const root = $('#helpPane');
  root.innerHTML = `<div class="help-search">${icon('search')}<input id="helpQ" placeholder="Search help… e.g. “fade”, “count”, “recital”"></div>
    <button class="btn sm" id="helpTour" style="width:100%;justify-content:center;margin-bottom:12px">${icon('compass')}Take the guided tour</button>
    <div id="helpItems">${HELP.map(([t, b], i) => `<details class="help-item" ${i === 2 ? 'open' : ''}><summary>${t}</summary><div class="hb">${b}</div></details>`).join('')}</div>
    <details class="help-item" id="missBox"><summary>Requests Wavly didn’t understand</summary><div class="hb" id="missList"></div></details>
    <div class="help-h">Keyboard shortcuts</div>
    <table class="kbd-table">${KEYS.map(([a, k]) => `<tr><td>${a}</td><td>${k.split(' / ').map(x => `<kbd>${esc(x)}</kbd>`).join(' / ')}</td></tr>`).join('')}</table>`;
  bindTry(root);
  $$('[data-try]', root).forEach(s => s.addEventListener('click', () => switchTab('assistant')));
  $('#helpTour').onclick = () => startTour();
  $('#missBox').addEventListener('toggle', () => { const a = AI.misses(), b = $('#missList'); b.innerHTML = a.length ? `<p>These are saved only on this computer. Copy them and send them to whoever looks after Wavly for you, so it can learn them.</p><ul>${a.slice(-20).reverse().map(x => `<li>${esc(x.t)}</li>`).join('')}</ul><button class="btn sm">Copy the list</button>` : '<p>None yet. If Wavly ever doesn’t follow you, the request is noted here.</p>'; const c = $('button', b); if (c) c.onclick = () => navigator.clipboard.writeText(a.map(x => x.t).join('\n')).then(() => toast('Copied')); });
  $('#helpQ').addEventListener('input', e => {
    const q = e.target.value.toLowerCase();
    $$('.help-item', root).forEach(d => { const m = d.textContent.toLowerCase().includes(q); d.style.display = m ? '' : 'none'; if (q && m) d.open = true; });
  });
}

// ---------- Tour ----------
const TOUR = [
  { sel: null, title: 'Welcome to Wavly', text: 'This quick tour shows you around. It takes about a minute — you can skip it and come back anytime from the compass button at the top.' },
  { sel: '#btnOpen', title: 'Open your music', text: 'Open a song here, or just drag a file onto the window. Use “Add song” to bring in more songs for a mix.' },
  { sel: '#timelineWrap', title: 'The timeline', text: 'Your song appears here. Drag across it to select a part. Click to move the playhead. Hold Ctrl and scroll to zoom in.' },
  { sel: '#rulerWrap', title: 'The song map', text: 'After a second or two, Wavly labels the parts it hears: intro, verse, chorus and so on. Click one to select it, double-click to play it, right-click for more.' },
  { sel: '#tgCounts', title: '8-counts & snapping', text: 'Wavly finds the beat and labels every 1–8 above the music. Turn on Snap so your edits land right on the beat.' },
  { sel: '#tab-assistant .composer', title: 'Just ask', text: 'Type what you want in your own words, like “cut to 2:25 but keep the ending”. If it’s not quite right, say “a little more” or “try a different cut”. If Wavly isn’t sure, it will ask.' },
  { sel: '#sideTabs [data-tab="effects"]', title: 'Effects & dance tools', text: 'Everything is also one click away here: fit to length, fades, speed, key, count-ins, vocals, sound effects and the mix builder.' },
  { sel: '#transport', title: 'Play & practice', text: 'Play, loop a section, record a voice-over, and change the practice speed without changing the key.' },
  { sel: '.mode-switch', title: 'Show Mode', text: 'Running a recital? Show Mode plays your songs in order with the gaps you choose and shows what’s up next.' },
  { sel: '#btnExport', title: 'Export', text: 'When it sounds right, export an MP3 or WAV. Don’t worry about mistakes — Ctrl+Z and the History tab undo anything.' },
  { sel: '#sideTabs [data-tab="help"]', title: 'Help is always here', text: 'Short how-tos live in the Help tab, and every button explains itself when you hover over it. Have fun!' }
];
let tourI = 0;
function startTour() { switchMode('editor'); tourI = 0; $('#tour').hidden = false; showTourStep(); }
function endTour() { $('#tour').hidden = true; S.tourDone = true; saveSettings(); }
function showTourStep() {
  const st = TOUR[tourI];
  const hole = $('.tour-hole'), card = $('.tour-card');
  if (st.sel && st.sel.includes('effects')) switchTab('assistant');
  let r = null;
  const target = st.sel ? $(st.sel) : null;
  if (target) { r = target.getBoundingClientRect(); hole.style.display = ''; hole.style.left = (r.left - 6) + 'px'; hole.style.top = (r.top - 6) + 'px'; hole.style.width = (r.width + 12) + 'px'; hole.style.height = (r.height + 12) + 'px'; }
  else { hole.style.display = ''; hole.style.left = innerWidth / 2 + 'px'; hole.style.top = innerHeight / 2 + 'px'; hole.style.width = '0px'; hole.style.height = '0px'; }
  card.innerHTML = `<div class="step-n">Step ${tourI + 1} of ${TOUR.length}</div><h3>${st.title}</h3><p>${st.text}</p><div class="tour-f"><div class="dots">${TOUR.map((_, i) => `<i class="${i === tourI ? 'on' : ''}"></i>`).join('')}</div><button class="btn sm ghost" data-skip>${tourI === TOUR.length - 1 ? 'Close' : 'Skip'}</button>${tourI > 0 ? '<button class="btn sm" data-back>Back</button>' : ''}<button class="btn sm primary" data-next>${tourI === TOUR.length - 1 ? 'Finish' : 'Next'}</button></div>`;
  const cw = 340, ch = card.offsetHeight || 190;
  let x, y;
  if (!r) { x = innerWidth / 2 - cw / 2; y = innerHeight / 2 - ch / 2; }
  else {
    x = Math.min(innerWidth - cw - 16, Math.max(16, r.left + r.width / 2 - cw / 2));
    y = r.bottom + 16;
    if (y + ch > innerHeight - 16) y = r.top - ch - 16;
    if (y < 16) { y = Math.max(16, r.top + 20); x = r.left > innerWidth / 2 ? r.left - cw - 20 : r.right + 20; x = Math.min(innerWidth - cw - 16, Math.max(16, x)); }
  }
  card.style.left = x + 'px'; card.style.top = y + 'px';
  $('[data-next]', card).onclick = () => { if (tourI < TOUR.length - 1) { tourI++; showTourStep(); } else endTour(); };
  $('[data-skip]', card).onclick = endTour;
  if ($('[data-back]', card)) $('[data-back]', card).onclick = () => { tourI--; showTourStep(); };
}
UI.startTour = startTour;

// ---------- Track headers ----------
function renderHeaders() {
  const root = $('#headers');
  root.innerHTML = '';
  const kindLabel = { audio: 'Song', sfx: 'Sound effects', count: 'Count-in', voice: 'Voice-over' };
  P.S.tracks.forEach((t, i) => {
    const n = el(`<div class="track-h ${P.targets.includes(t.id) ? 'target' : ''}" style="--c:${t.color}" data-id="${t.id}">
      <div class="th-top"><div class="th-name" title="Double-click to rename">${esc(t.name)}</div>
        <div class="th-btns"><button class="th-b m ${t.mute ? 'on' : ''}" data-tip="Mute">M</button><button class="th-b s ${t.solo ? 'on' : ''}" data-tip="Solo — hear only this track">S</button><button class="th-b x" data-tip="Delete track">${icon('x')}</button></div></div>
      <div class="th-row" data-tip="Track volume">${icon('volume')}<input type="range" class="vol" min="0" max="1.5" step="0.01" value="${t.vol}"></div>
      <div class="th-row" data-tip="Left / right balance"><span>L</span><input type="range" class="pan" min="-1" max="1" step="0.01" value="${t.pan}"><span>R</span></div>
      <div class="th-meta">${kindLabel[t.kind] || 'Track'}, ${fmt(t.clips.length ? P.trackEnd(t) - t.clips[0].start : 0)}</div></div>`);
    const vol = $('.vol', n), pan = $('.pan', n);
    const setP = (inp, min, max) => inp.style.setProperty('--p', ((inp.value - min) / (max - min) * 100) + '%');
    setP(vol, 0, 1.5); setP(pan, -1, 1);
    vol.oninput = () => { t.vol = +vol.value; setP(vol, 0, 1.5); P.liveMix(); };
    vol.onchange = () => P.commit(`${t.name} volume`);
    pan.oninput = () => { t.pan = +pan.value; setP(pan, -1, 1); P.liveMix(); };
    pan.onchange = () => P.commit(`${t.name} balance`);
    pan.ondblclick = () => { t.pan = 0; pan.value = 0; setP(pan, -1, 1); P.commit(`${t.name} balance`); };
    $('.m', n).onclick = e => { e.stopPropagation(); t.mute = !t.mute; P.commit(`${t.mute ? 'Mute' : 'Unmute'} ${t.name}`); P.liveMix(); };
    $('.s', n).onclick = e => { e.stopPropagation(); t.solo = !t.solo; P.commit(`${t.solo ? 'Solo' : 'Unsolo'} ${t.name}`); P.liveMix(); };
    $('.x', n).onclick = async e => {
      e.stopPropagation();
      if (!(await UI.confirm(`Delete “${t.name}”?`, 'You can undo this with Ctrl+Z.', 'Delete track', true))) return;
      P.S.tracks = P.S.tracks.filter(x => x !== t); P.targets = P.targets.filter(x => x !== t.id);
      P.commit(`Delete track ${t.name}`); refreshAll(); scheduleBeats();
    };
    const name = $('.th-name', n);
    name.ondblclick = e => {
      e.stopPropagation(); name.contentEditable = 'true'; name.focus();
      const r = document.createRange(); r.selectNodeContents(name); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    };
    const finish = () => { if (name.contentEditable !== 'true') return; name.contentEditable = 'false'; const v = name.textContent.trim(); if (v && v !== t.name) { t.name = v; P.commit('Rename track'); } else name.textContent = t.name; };
    name.onblur = finish;
    name.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } if (e.key === 'Escape') { name.textContent = t.name; name.blur(); } e.stopPropagation(); };
    n.addEventListener('click', e => {
      if (e.target.closest('input,button,[contenteditable="true"]')) return;
      const k = P.targets.indexOf(t.id);
      if (e.ctrlKey || e.shiftKey) { if (k >= 0) P.targets.splice(k, 1); else P.targets.push(t.id); }
      else P.targets = k >= 0 && P.targets.length === 1 ? [] : [t.id];
      renderHeaders(); refreshFxTarget(); T.invalidate();
    });
    root.appendChild(n);
  });
  applyIcons(root);
}

// ---------- Refresh ----------
function refreshBpm() {
  const b = P.S.beat;
  $('#bpmVal').textContent = b ? Math.round(b.bpm) : (P.hasAudio() ? '—' : '—');
}
function refreshDirty() { $('#dirtyDot').hidden = !P.dirty; }
function refreshSel() {
  const s = P.sel;
  $('#selInfo').innerHTML = s.b - s.a > 0.005 ? `Selected <b>${fmt(s.a)}</b> – <b>${fmt(s.b)}</b> · ${fmt(s.b - s.a)}` : (P.hasAudio() ? 'No selection · whole song' : '');
  refreshFxTarget();
}
function refreshToggles() {
  $('#tgSnap').classList.toggle('on', T.opts.snap);
  $('#tgCounts').classList.toggle('on', T.opts.counts);
  $('#tgEnv').classList.toggle('on', T.opts.env);
  $('#trLoop').classList.toggle('on', P.S.loop.on);
}
function refreshAll() {
  renderHeaders(); renderHistory(); refreshBpm(); refreshDirty(); refreshSel(); refreshToggles();
  $('#btnUndo').disabled = !P.canUndo(); $('#btnRedo').disabled = !P.canRedo();
  $('#dropzone').hidden = P.hasAudio() || P.S.tracks.length > 0;
  $('#timeTotal').textContent = fmtLong(P.end());
  if ($('#projName') !== document.activeElement) $('#projName').value = P.S.name || 'Untitled';
  T.prunePeaks(); T.resize();
}
UI.refreshAll = refreshAll;
function fmtLong(t) { const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`; }
P.on(w => {
  if (w === 'change' || w === 'load') { refreshAll(); if (w === 'load') { T.fit(); } }
  if (w === 'transport') { $('#trPlay').innerHTML = icon(P.isPlaying() ? 'pauseFill' : 'play'); T.invalidate(); }
  if (w === 'seek') T.invalidate();
  if (w === 'speed') { $('#speedSel').value = '1'; toast('Practice speed isn’t available on this computer right now.', true); }
});
T.onSelect = () => { refreshSel(); };
T.onChange = (label) => { P.commit(label); refreshAll(); };

// ---------- Editing commands ----------
const hasSel = () => P.sel.b - P.sel.a > 0.005;
const cmd = {
  undo: () => { if (P.canUndo()) { P.stop(); const l = P.history.stack[P.history.idx].label; P.undo(); toast(`Undid: ${l}`); scheduleBeats(); } },
  redo: () => { if (P.canRedo()) { P.stop(); P.redo(); toast(`Redid: ${P.history.stack[P.history.idx].label}`); scheduleBeats(); } },
  copy: () => { if (!hasSel()) return toast('Select something to copy first.', true); P.copyRange(P.sel.a, P.sel.b); toast(`Copied ${fmt(P.sel.b - P.sel.a)}`); },
  cut: () => { if (!hasSel()) return toast('Select something to cut first.', true); P.copyRange(P.sel.a, P.sel.b); const [a, b] = [P.sel.a, P.sel.b]; run('Cut', async () => { const m = O.deleteRange(a, b); P.sel = { a: 0, b: 0 }; P.playhead = a; return m; }); },
  paste: () => { if (!P.clipboard) return toast('Nothing copied yet.', true); run('Paste', async () => { P.paste(P.playhead); return `Pasted ${fmt(P.clipboard.dur)} at ${fmt(P.playhead)}`; }); },
  del: () => { if (!hasSel()) return toast('Drag across the part you want to delete first.', true); const [a, b] = [P.sel.a, P.sel.b]; run('Delete', async () => { const m = await O.smartDelete(a, b); P.sel = { a: 0, b: 0 }; P.playhead = a; return m; }); },
  split: () => { if (!P.hasAudio()) return; run('Split', async () => O.split(P.playhead)); },
  crop: () => { if (!hasSel()) return toast('Select the part you want to keep first.', true); const [a, b] = [P.sel.a, P.sel.b]; run('Crop', async () => { const m = O.crop(a, b); P.sel = { a: 0, b: 0 }; P.playhead = 0; return m; }); },
  silence: () => doFx('silence'),
  loop: () => {
    if (hasSel()) { P.S.loop = { on: !(P.S.loop.on && Math.abs(P.S.loop.a - P.sel.a) < 0.01 && Math.abs(P.S.loop.b - P.sel.b) < 0.01), a: P.sel.a, b: P.sel.b }; }
    else if (P.S.loop.b > P.S.loop.a) P.S.loop.on = !P.S.loop.on;
    else return toast('Drag across the part you want to loop first.', true);
    toast(P.S.loop.on ? `Looping ${fmt(P.S.loop.a)}–${fmt(P.S.loop.b)}` : 'Loop off');
    if (P.S.loop.on && P.isPlaying()) P.play(P.S.loop.a);
    refreshToggles(); T.invalidate();
  },
  marker: () => { if (!P.hasAudio()) return; run('Add marker', async () => O.addMarker(P.playhead, null)); },
  selectAll: () => { if (!P.hasAudio()) return; P.sel = { a: 0, b: P.end() }; refreshSel(); T.invalidate(); }
};
UI.cmd = cmd;

// ---------- Context menu ----------
T.onContext = (cx, cy, t, li) => {
  const track = li >= 0 ? P.S.tracks[li] : null;
  const cl = track && track.clips.find(c => t >= c.start && t <= c.start + c.dur);
  openMenu($('#ctxmenu'), [
    { label: 'Play from here', icon: 'play', run: () => P.play(Math.max(0, t)) },
    { label: 'Split here', icon: 'split', run: () => { P.playhead = t; cmd.split(); } },
    '-',
    { label: 'Cut', icon: 'scissors', key: 'Ctrl+X', disabled: !hasSel(), run: cmd.cut },
    { label: 'Copy', icon: 'copy', key: 'Ctrl+C', disabled: !hasSel(), run: cmd.copy },
    { label: 'Paste here', icon: 'paste', key: 'Ctrl+V', disabled: !P.clipboard, run: () => { P.playhead = t; cmd.paste(); } },
    { label: 'Delete selection', icon: 'trash', key: 'Del', disabled: !hasSel(), run: cmd.del },
    '-',
    { label: 'Select this clip', icon: 'crop', disabled: !cl, run: () => { P.sel = { a: cl.start, b: cl.start + cl.dur }; refreshSel(); T.invalidate(); } },
    { label: 'Fade in selection', icon: 'fadeIn', disabled: !hasSel(), run: () => run('Fade in', () => { const { a, b } = P.sel; return P.applyTargets(a, b, x => D.fade(x, b - a, 0), { xf: 0.003 }).then(() => `Faded in ${fmt(a)}–${fmt(b)}`); }) },
    { label: 'Fade out and end here', icon: 'fadeOut', disabled: !hasSel(), run: () => run('Fade out', () => O.fadeOut(P.sel.a, P.sel.b)) },
    { label: 'Loop selection', icon: 'loop', key: 'L', disabled: !hasSel(), run: cmd.loop },
    '-',
    { label: 'Add marker here', icon: 'dot', key: 'M', run: () => run('Add marker', async () => O.addMarker(t, null)) },
    { label: 'Count 1 is here', icon: 'grid', disabled: !P.S.beat, run: () => run('Set count 1', async () => O.setCountOne(t)) },
    ...(track ? ['-', { label: `Delete track “${track.name}”`, icon: 'x', run: () => $(`.track-h[data-id="${track.id}"] .x`).click() }] : [])
  ], cx, cy);
};

// ---------- Recording ----------
let rec = null;
async function toggleRec() {
  if (rec) { rec.mr.stop(); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { return toast('No microphone found, or Windows blocked access. Check Settings → Privacy → Microphone.', true); }
  const mr = new MediaRecorder(stream);
  const chunks = []; const at = P.playhead;
  mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  mr.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    P.stop(); rec = null; $('#trRec').classList.remove('on');
    try {
      const buf = await P.decode(await new Blob(chunks, { type: mr.mimeType }).arrayBuffer());
      if (buf.duration < 0.2) return toast('That recording was too short.', true);
      await run('Record voice-over', async () => O.addRecording(D.normalizePeak(buf, -3), at));
    } catch (e) { toast('Couldn’t save the recording: ' + e.message, true); }
  };
  mr.start(200);
  rec = { mr };
  $('#trRec').classList.add('on');
  toast('Recording… click the microphone again to stop');
  if (P.hasAudio()) P.play(at);
}

// ---------- Modes & tabs ----------
function switchTab(name) {
  $$('.st-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
  if (name === 'history') renderHistory();
}
UI.switchTab = switchTab;
function switchMode(m) {
  $$('.mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  $('#editor').hidden = m !== 'editor'; $('#show').hidden = m !== 'show';
  $('#transport').style.display = m === 'editor' ? '' : 'none';
  $('#app').style.gridTemplateRows = m === 'editor' ? '46px 1fr 64px' : '46px 1fr';
  if (m === 'show') { P.stop(); window.Show && window.Show.enter(); }
  else { window.Show && window.Show.leave(); T.resize(); }
  UI.mode = m;
}
UI.switchMode = switchMode;
UI.mode = 'editor';

// ---------- Keyboard ----------
document.addEventListener('keydown', e => {
  if ($('#modalRoot').children.length || !$('#tour').hidden) { if (!$('#tour').hidden && e.key === 'Escape') endTour(); return; }
  const typing = e.target.closest('input, textarea, select, [contenteditable="true"]');
  if (e.target.id === 'prompt' && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && said.length && (!e.target.value || said.includes(e.target.value))) { e.preventDefault(); saidI = Math.max(0, Math.min(said.length, saidI + (e.key === 'ArrowUp' ? -1 : 1))); e.target.value = said[saidI] || ''; autoGrow(); return; }
  if (e.key === 'Enter' && e.target.id === 'prompt' && !e.shiftKey) { e.preventDefault(); sendPrompt(); return; }
  const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && k === 'k') { e.preventDefault(); switchMode('editor'); switchTab('assistant'); $('#prompt').focus(); return; }
  if (ctrl && k === 's') { e.preventDefault(); saveProject(e.shiftKey); return; }
  if (ctrl && k === 'o') { e.preventDefault(); openDialog(); return; }
  if (ctrl && k === 'e') { e.preventDefault(); exportDialog(); return; }
  if (typing) return;
  if (UI.mode === 'show') { if (window.Show) window.Show.key(e); return; }
  if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); cmd.undo(); return; }
  if ((ctrl && k === 'y') || (ctrl && e.shiftKey && k === 'z')) { e.preventDefault(); cmd.redo(); return; }
  if (ctrl && k === 'x') { e.preventDefault(); cmd.cut(); return; }
  if (ctrl && k === 'c') { e.preventDefault(); cmd.copy(); return; }
  if (ctrl && k === 'v') { e.preventDefault(); cmd.paste(); return; }
  if (ctrl && k === 'a') { e.preventDefault(); cmd.selectAll(); return; }
  if (ctrl) return;
  switch (e.key) {
    case ' ': e.preventDefault(); P.toggle(); break;
    case 'Home': P.seek(0); T.ensureVisible(0); break;
    case 'End': P.seek(P.end()); T.ensureVisible(P.end()); break;
    case 'ArrowLeft': P.seek(P.position() - (e.shiftKey ? 5 : 1)); T.ensureVisible(P.playhead); break;
    case 'ArrowRight': P.seek(P.position() + (e.shiftKey ? 5 : 1)); T.ensureVisible(P.playhead); break;
    case 'Delete': case 'Backspace': cmd.del(); break;
    case 'Escape': P.sel = { a: 0, b: 0 }; refreshSel(); T.invalidate(); break;
    case '+': case '=': T.zoom(1.4); break;
    case '-': case '_': T.zoom(1 / 1.4); break;
    default:
      if (k === 's') cmd.split();
      else if (k === 'l') cmd.loop();
      else if (k === 'm') cmd.marker();
  }
});

document.addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.closest('.modal, .tour-card') && document.activeElement === b && e.detail) b.blur(); });

// ---------- Song map (sections) ----------
T.onSectionMenu = (x, y, sec, t) => {
  const kinds = Object.entries(O.TYPES), sel = hasSel();
  if (!sec && !sel) return;
  const [a, b] = sec ? [sec.a, sec.b] : [P.sel.a, P.sel.b], nm = sec ? O.secName(sec, false) : 'selection';
  const cmdSay = (l, q) => ({ label: l, run: () => ask(q) });
  openMenu($('#ctxmenu'), [
    { label: `Play ${nm}`, icon: 'play', run: () => P.play(a) },
    ...(sec ? [cmdSay(`Loop ${nm}`, `loop ${fmt(a)} to ${fmt(b)}`), cmdSay(`Repeat ${nm}`, `repeat ${fmt(a)} to ${fmt(b)}`), cmdSay(`Remove ${nm}`, `remove ${fmt(a)} to ${fmt(b)}`)] : []), '-',
    ...kinds.map(([k, l]) => ({ label: `This is ${k === 'intro' || k === 'ending' ? 'the' : 'a'} ${l.toLowerCase()}`, run: () => run('Label part', async () => O.setSection(k, a, b)) })),
    { label: 'Name it something else…', icon: 'env', run: async () => { const v = await modal({ title: 'Name this part', ok: 'Save', fields: [{ key: 'n', label: 'Name', type: 'text', value: '', placeholder: 'e.g. Turn sequence' }] }); if (v && v.n && v.n.trim()) run('Label part', async () => O.setSection(v.n.trim(), a, b)); } }
  ], x, y);
};

// ---------- Drag & drop ----------
let dragDepth = 0;
window.addEventListener('dragenter', e => { if (e.dataTransfer.types.includes('Files')) { dragDepth++; if (UI.mode === 'editor') $('#dragHint').hidden = false; } });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#dragHint').hidden = true; });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => {
  e.preventDefault(); dragDepth = 0; $('#dragHint').hidden = true;
  const files = Array.from(e.dataTransfer.files || []);
  if (!files.length) return;
  if (UI.mode === 'show' && window.Show) return window.Show.addFiles(files);
  openFiles(files.map(f => ({ name: f.name, path: window.native ? window.native.pathForFile(f) : '', read: () => f.arrayBuffer() })));
});

// ---------- Bind & start ----------
function bind() {
  $('#btnOpen').onclick = openDialog; $('#dzOpen').onclick = openDialog; $('#btnAddSong').onclick = addSongDialog;
  $('#btnSave').onclick = () => saveProject(false);
  $('#btnExport').onclick = () => exportDialog();
  $('#btnUndo').onclick = cmd.undo; $('#btnRedo').onclick = cmd.redo;
  $('#btnFile').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); openMenu($('#menu'), [
    { label: 'New project', icon: 'plus', run: newProject },
    { label: 'Open song or project…', icon: 'folder', key: 'Ctrl+O', run: openDialog },
    { label: 'Add song as new track…', icon: 'music', run: addSongDialog },
    '-',
    { label: 'Save project', icon: 'save', key: 'Ctrl+S', run: () => saveProject(false) },
    { label: 'Save project as…', icon: 'save', key: 'Ctrl+Shift+S', run: () => saveProject(true) },
    { label: 'Export MP3 / WAV…', icon: 'download', key: 'Ctrl+E', run: () => exportDialog() },
    '-',
    { label: 'Batch fix & convert songs…', icon: 'sliders', run: batchDialog },
    { label: 'Settings', icon: 'gear', run: settingsDialog },
    { label: 'Guided tour', icon: 'compass', run: startTour },
    { label: 'About Wavly', icon: 'help', run: aboutDialog }
  ], r.left, r.bottom + 6); };
  $('#btnSettings').onclick = settingsDialog;
  $('#btnTour').onclick = startTour; $('#dzTour').onclick = startTour;
  $('#projName').addEventListener('change', e => { P.S.name = e.target.value.trim() || 'Untitled'; P.commit('Rename project'); });
  $('#projName').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
  $$('.mode-btn').forEach(b => b.onclick = () => switchMode(b.dataset.mode));
  $$('.st-btn').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  $('#btnCut').onclick = cmd.cut; $('#btnCopy').onclick = cmd.copy; $('#btnPaste').onclick = cmd.paste;
  $('#btnDelete').onclick = cmd.del; $('#btnSplit').onclick = cmd.split; $('#btnCrop').onclick = cmd.crop; $('#btnSilence').onclick = cmd.silence;
  $('#tgSnap').onclick = () => { T.opts.snap = !T.opts.snap; S.snap = T.opts.snap; saveSettings(); refreshToggles(); if (T.opts.snap && !P.S.beat) scheduleBeats(); };
  $('#tgCounts').onclick = () => { T.opts.counts = !T.opts.counts; S.counts = T.opts.counts; saveSettings(); refreshToggles(); T.invalidate(); if (T.opts.counts && !P.S.beat) scheduleBeats(); };
  $('#tgEnv').onclick = () => { T.opts.env = !T.opts.env; refreshToggles(); T.invalidate(); if (T.opts.env) toast('Click a track to add volume points; drag to move; double-click to remove.'); };
  $('#btnBpm').onclick = e => {
    if (!P.hasAudio()) return; const q = e.currentTarget.getBoundingClientRect(), no = !P.S.beat, go = (l, f) => () => run(l, async () => f(), { busy: 'Counting…' });
    openMenu($('#menu'), [
      { label: 'Find the beat again', icon: 'search', run: go('Find the beat', () => O.detectBeats()) }, '-',
      { label: 'Count 1 is at the playhead', icon: 'grid', disabled: no, run: go('Set count 1', () => O.setCountOne(P.position())) },
      { label: 'Count twice as fast', icon: 'up', disabled: no, run: go('Count faster', () => O.scaleCounts(true)) },
      { label: 'Count half as fast', icon: 'down', disabled: no, run: go('Count slower', () => O.scaleCounts(false)) },
      { label: 'Count in 8s', icon: 'list', disabled: no, run: go('Count in 8s', () => O.setCycle(8)) },
      { label: 'Count in 6s (waltz)', icon: 'list', disabled: no, run: go('Count in 6s', () => O.setCycle(6)) }
    ], q.left, q.bottom + 6);
  };
  $('#btnZoomIn').onclick = () => T.zoom(1.5); $('#btnZoomOut').onclick = () => T.zoom(1 / 1.5); $('#btnZoomFit').onclick = () => T.fit();
  $('#trPlay').onclick = () => P.toggle();
  $('#trStop').onclick = () => { P.stop(); };
  $('#trStart').onclick = () => { P.seek(0); T.ensureVisible(0); };
  $('#trLoop').onclick = cmd.loop;
  $('#trRec').onclick = toggleRec;
  $('#speedSel').onchange = e => { P.setSpeed(+e.target.value); if (+e.target.value !== 1) toast(`Practice speed ${Math.round(e.target.value * 100)}% — same key, the song isn’t changed`); };
  const vol = $('#volume'); const sv = () => vol.style.setProperty('--p', (vol.value / 1.5 * 100) + '%');
  vol.oninput = () => { P.setVolume(+vol.value); sv(); }; sv();
  $('#send').onclick = sendPrompt;
  $('#prompt').addEventListener('input', autoGrow);
  if (window.native) window.native.onOpenPath(async p => {
    const name = p.split(/[\\/]/).pop();
    openFiles([{ name, path: p, read: async () => { const u = await window.native.readFile(p); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); } }]);
  });
}
let lastTimeText = '';
function frame() {
  P.tick();
  const pos = P.position();
  if (P.isPlaying()) { if (!T.isDragging()) T.ensureVisible(pos); T.invalidate(); }
  T.draw();
  const tt = fmtLong(pos);
  if (tt !== lastTimeText) {
    $('#timeNow').textContent = tt; lastTimeText = tt;
    const b = P.S.beat;
    const bk = b && T.opts.counts ? A.beatIndex(b, pos) : -1;
    if (bk >= 0) {
      $('#timeCount').textContent = b.c[bk];
    } else $('#timeCount').textContent = '';
  }
  const m = P.meter();
  $('#meterBar').style.width = Math.min(100, m * 100) + '%';
  requestAnimationFrame(frame);
}
function start() {
  applyIcons();
  T.opts.snap = S.snap; T.opts.counts = S.counts;
  T.init();
  bind();
  renderFx(); renderHelp(); renderChips(); welcome();
  P.resetHistory('New project');
  P.setDirty(false);
  refreshAll();
  $('#trPlay').innerHTML = icon('play');
  requestAnimationFrame(frame);
  applyZoom(); offerRecovery(); setTimeout(checkUpdate, 4000);
  if (!S.tourDone) setTimeout(startTour, 700);
  window.addEventListener('resize', () => { if (!$('#tour').hidden) showTourStep(); });
}
document.addEventListener('DOMContentLoaded', start);
})();
