/* Wavly — Show Mode: run a recital playlist with gaps, auto-advance, countdown and cue sheet */
(function () {
'use strict';
const UI = window.UI, P = window.Project, D = window.DSP, O = window.Ops;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const fmt = O.fmt, esc = UI.esc;
const Show = {};
let items = [];
try { items = JSON.parse(localStorage.getItem('wavly.show') || '[]'); } catch (e) { items = []; }
const save = () => { try { localStorage.setItem('wavly.show', JSON.stringify(items.filter(i => i.path))); } catch (e) { /* ignore */ } };
const audio = new Audio();
audio.preload = 'auto';
let cur = -1, gapTimer = null, gapEnd = 0, raf = 0, active = false, fading = false;
const uid = () => 's' + Math.random().toString(36).slice(2, 9);
const srcOf = it => it.url || (window.native && it.path ? window.native.fileUrl(it.path) : '');

function probe(it) {
  const a = new Audio();
  a.preload = 'metadata';
  a.src = srcOf(it);
  a.onloadedmetadata = () => { it.dur = a.duration; save(); render(); };
  a.onerror = () => { it.missing = true; render(); };
}
Show.addFiles = function (files) {
  for (const f of files) {
    const path = f.path || (window.native && f instanceof File ? window.native.pathForFile(f) : '');
    const it = { id: uid(), path, title: (f.name || 'Song').replace(/\.[^.]+$/, ''), cls: '', gap: 10, dur: 0 };
    if (!path && f instanceof File) it.url = URL.createObjectURL(f);
    items.push(it); probe(it);
  }
  save(); render();
};
async function addDialog() {
  const files = await UI.pickFiles({ audio: true, multi: true, title: 'Add songs to the show' });
  if (!files.length) return;
  Show.addFiles(files.map(f => ({ name: f.name, path: f.path })));
}
async function addFromEditor() {
  if (!P.hasAudio()) return UI.toast('There’s no song open in the Editor.', true);
  UI.busy('Rendering the editor song…');
  try {
    const buf = D.normalizeLoudness(await P.renderMix(0, P.end()), UI.settings.lufs);
    const bytes = await D.encodeMp3(buf, 256, { title: P.S.name });
    UI.unbusy();
    const p = await UI.saveBytes(bytes, (P.S.name || 'Song') + '.mp3', [{ name: 'MP3', extensions: ['mp3'] }]);
    if (!p) return;
    if (!window.native) return UI.toast('Saved. Add the saved file to the show with Add songs.');
    Show.addFiles([{ name: p.split(/[\\/]/).pop(), path: p }]);
  } catch (e) { UI.unbusy(); UI.toast(e.message, true); }
}
function total() { return items.reduce((s, it, i) => s + (it.dur || 0) + (i < items.length - 1 ? +it.gap || 0 : 0), 0); }
function render() {
  const list = $('#showList');
  $('#showEmpty').hidden = items.length > 0;
  list.innerHTML = items.map((it, i) => `<div class="show-row ${i === cur ? 'playing' : ''}" draggable="true" data-i="${i}">
    <span class="num">${i === cur ? '▶' : i + 1}</span>
    <input class="t-title" value="${esc(it.title)}" data-k="title" title="${esc(it.path || '')}">
    <input value="${esc(it.cls)}" placeholder="e.g. Junior Jazz" data-k="cls">
    <span class="len">${it.missing ? '<span style="color:var(--red)">missing</span>' : it.dur ? fmt(it.dur) : '…'}</span>
    <span class="gap"><input type="number" min="0" max="600" step="1" value="${it.gap}" data-k="gap"><span class="muted">s</span></span>
    <span class="acts"><button class="icon-btn" data-play="${i}" title="Play this song">${icon('play')}</button><button class="icon-btn del" data-del="${i}" title="Remove from show">${icon('x')}</button></span></div>`).join('');
  $$('.show-row', list).forEach(row => {
    const i = +row.dataset.i;
    $$('input', row).forEach(inp => inp.addEventListener('change', () => { items[i][inp.dataset.k] = inp.dataset.k === 'gap' ? Math.max(0, +inp.value || 0) : inp.value; save(); updateTotals(); updateNow(); }));
    $('[data-play]', row).onclick = () => playIndex(i);
    $('[data-del]', row).onclick = () => { if (i === cur) stop(true); items.splice(i, 1); if (cur > i) cur--; save(); render(); };
    row.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-show', String(i)); row.classList.add('dragging'); });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    row.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-show')) { e.preventDefault(); row.classList.add('drop-above'); } });
    row.addEventListener('dragleave', () => row.classList.remove('drop-above'));
    row.addEventListener('drop', e => {
      const from = e.dataTransfer.getData('text/x-show'); if (from === '') return;
      e.preventDefault(); e.stopPropagation(); row.classList.remove('drop-above');
      const f = +from, curItem = items[cur];
      const [m] = items.splice(f, 1);
      items.splice(f < i ? i - 1 : i, 0, m);
      cur = curItem ? items.indexOf(curItem) : -1;
      save(); render();
    });
  });
  applyIcons(list);
  updateTotals(); updateNow();
}
function updateTotals() {
  $('#showTotal').textContent = items.length ? `${items.length} song${items.length === 1 ? '' : 's'} · total running time ${fmt(total())} (including gaps)` : '';
}
function updateNow() {
  const it = items[cur];
  const next = items[cur + 1] || (cur < 0 ? items[0] : null);
  $('#nowTitle').textContent = it ? it.title : (items.length ? 'Press play to start the show' : '—');
  $('#nowClass').textContent = it ? it.cls : '';
  $('#nextTitle').textContent = next ? next.title + (next.cls ? ` — ${next.cls}` : '') : (items.length ? 'End of show' : '—');
  $('#showPlay').innerHTML = icon(!audio.paused ? 'pauseFill' : 'play');
}
function playIndex(i) {
  clearTimeout(gapTimer); gapTimer = null; $('#nextCount').textContent = '';
  if (i < 0 || i >= items.length) { stop(true); $('#nowLabel').textContent = 'Show finished'; return; }
  cur = i;
  const it = items[i];
  audio.volume = 1; fading = false;
  audio.src = srcOf(it);
  audio.play().catch(() => UI.toast(`Couldn’t play “${it.title}” — the file may have moved.`, true));
  $('#nowLabel').textContent = `Now playing · ${i + 1} of ${items.length}`;
  render();
}
function stop(hard) {
  clearTimeout(gapTimer); gapTimer = null; $('#nextCount').textContent = '';
  if (hard || audio.paused) { audio.pause(); audio.currentTime = 0; $('#nowLabel').textContent = 'Ready'; updateNow(); return; }
  // 2 second fade
  fading = true;
  const v0 = audio.volume, t0 = performance.now();
  const step = () => {
    const k = (performance.now() - t0) / 2000;
    if (k >= 1 || !fading) { audio.pause(); audio.volume = 1; fading = false; $('#nowLabel').textContent = 'Stopped'; updateNow(); return; }
    audio.volume = v0 * (1 - k); requestAnimationFrame(step);
  };
  step();
}
function toggle() {
  if (!items.length) return UI.toast('Add some songs to the show first.', true);
  if (gapTimer) { clearTimeout(gapTimer); gapTimer = null; playIndex(cur + 1); return; }
  if (cur < 0) return playIndex(0);
  if (audio.paused) { audio.play(); $('#nowLabel').textContent = `Now playing · ${cur + 1} of ${items.length}`; }
  else { audio.pause(); $('#nowLabel').textContent = 'Paused'; }
  updateNow();
}
audio.addEventListener('ended', () => {
  const it = items[cur];
  if (!$('#showAuto').checked || cur >= items.length - 1) { $('#nowLabel').textContent = cur >= items.length - 1 ? 'Show finished' : 'Waiting — press play for the next song'; updateNow(); return; }
  const gap = Math.max(0, +it.gap || 0);
  gapEnd = performance.now() + gap * 1000;
  $('#nowLabel').textContent = 'Between songs';
  gapTimer = setTimeout(() => playIndex(cur + 1), gap * 1000);
  updateNow();
});
audio.addEventListener('play', updateNow);
audio.addEventListener('pause', updateNow);
function tick() {
  if (!active) return;
  const d = audio.duration || 0, t = audio.currentTime || 0;
  $('#nowBar').style.width = d ? (t / d * 100) + '%' : '0%';
  $('#nowPos').textContent = fmt(t);
  $('#nowLeft').textContent = '−' + fmt(Math.max(0, d - t));
  if (gapTimer) $('#nextCount').textContent = 'Starts in ' + Math.ceil(Math.max(0, gapEnd - performance.now()) / 1000) + 's';
  raf = requestAnimationFrame(tick);
}
function printSheet() {
  if (!items.length) return UI.toast('Add songs first.', true);
  let sheet = $('#printSheet');
  if (!sheet) { sheet = document.createElement('div'); sheet.id = 'printSheet'; document.body.appendChild(sheet); }
  let clock = 0;
  sheet.innerHTML = `<h1>${esc(P.S.name && P.S.name !== 'Untitled' ? P.S.name : 'Recital')} — Cue sheet</h1><div>${items.length} songs · ${fmt(total())} total · printed ${new Date().toLocaleDateString()}</div>
    <table><tr><th>#</th><th>Starts</th><th>Song</th><th>Class / dance</th><th>Length</th><th>Gap after</th></tr>
    ${items.map((it, i) => { const row = `<tr><td>${i + 1}</td><td>${fmt(clock)}</td><td>${esc(it.title)}</td><td>${esc(it.cls)}</td><td>${fmt(it.dur || 0)}</td><td>${i < items.length - 1 ? it.gap + 's' : ''}</td></tr>`; clock += (it.dur || 0) + (+it.gap || 0); return row; }).join('')}</table>`;
  window.print();
}
Show.enter = function () { active = true; render(); cancelAnimationFrame(raf); tick(); };
Show.leave = function () { active = false; };
Show.key = function (e) {
  if (e.key === ' ') { e.preventDefault(); toggle(); }
  else if (e.key === 'ArrowRight') playIndex(cur + 1);
  else if (e.key === 'ArrowLeft') playIndex(Math.max(0, cur - 1));
  else if (e.key === 'Escape') stop(false);
};
document.addEventListener('DOMContentLoaded', () => {
  $('#showAdd').onclick = addDialog;
  $('#showPrint').onclick = printSheet;
  $('#showClear').onclick = async () => { if (items.length && await UI.confirm('Clear the show?', 'This removes all songs from the running order (your files aren’t deleted).', 'Clear', true)) { stop(true); items = []; cur = -1; save(); render(); } };
  $('#showPlay').onclick = toggle;
  $('#showNext').onclick = () => playIndex(cur + 1);
  $('#showPrev').onclick = () => playIndex(Math.max(0, cur - 1));
  $('#showStop').onclick = () => stop(false);
  $('.now-progress').addEventListener('click', e => { if (!audio.duration) return; const r = e.currentTarget.getBoundingClientRect(); audio.currentTime = (e.clientX - r.left) / r.width * audio.duration; });
  const head = $('.show-head-actions');
  const b = document.createElement('button'); b.className = 'btn ghost'; b.innerHTML = icon('wave') + 'Add editor song'; b.title = 'Save the song you’re editing and add it to the show';
  b.onclick = addFromEditor; head.insertBefore(b, head.children[1]);
  items.forEach(it => { if (!it.dur && it.path) probe(it); });
  render();
});
window.Show = Show;
})();
