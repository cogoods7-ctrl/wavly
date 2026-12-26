/* Wavly — sends heavy work to the background worker. Falls back to doing it here if the worker can't start. */
(function () {
'use strict';
let w = null, dead = false, seq = 0; const wait = new Map();
function start() {
  if (w || dead) return;
  try {
    w = new Worker('js/worker.js');
    w.onmessage = e => { const { id, r, pcm, err } = e.data, p = wait.get(id); if (!p) return; wait.delete(id); if (err) p.no(new Error(err)); else p.ok(pcm ? window.DSP.fromArrays(pcm[0], pcm[1] || pcm[0]) : r); };
    w.onerror = e => { console.warn('worker', e.message); if (wait.size && !dead) { dead = true; w = null; for (const p of wait.values()) p.redo(); wait.clear(); } };
  } catch (e) { dead = true; }
}
const pack = a => a instanceof AudioBuffer ? { __pcm: window.DSP.chans(a) } : a;
function call(lib, fn, args) {
  start();
  const local = async () => { await new Promise(r => setTimeout(r, 20)); return (lib === 'A' ? window.Analysis : window.DSP)[fn](...args); };
  if (dead) return local();
  return new Promise((ok, no) => { const id = ++seq; wait.set(id, { ok, no, redo: () => local().then(ok, no) }); w.postMessage({ id, lib, fn, args: args.map(pack) }); });
}
window.Jobs = { dsp: (fn, ...a) => call('D', fn, a), listen: (fn, ...a) => call('A', fn, a) };
})();
