/* Wavly — background worker: all heavy listening and processing happens here so the window stays responsive */
'use strict';
self.window = self;
self.AudioBuffer = class {
  constructor(o) { this.length = o.length; this.numberOfChannels = o.numberOfChannels; this.sampleRate = o.sampleRate; this.duration = o.length / o.sampleRate; this.d = o.data || Array.from({ length: o.numberOfChannels }, () => new Float32Array(o.length)); }
  getChannelData(c) { return this.d[c]; }
  copyToChannel(x, c) { this.d[c].set(x); }
};
importScripts('../vendor/lame.min.js', 'dsp.js', 'analysis.js');
const wrap = a => a && a.__pcm ? new AudioBuffer({ length: a.__pcm[0].length, numberOfChannels: a.__pcm.length, sampleRate: 44100, data: a.__pcm }) : a;
onmessage = async e => {
  const { id, lib, fn, args } = e.data;
  try {
    const r = await (lib === 'A' ? Analysis : DSP)[fn](...args.map(wrap));
    if (r instanceof AudioBuffer) { const p = r.d; postMessage({ id, pcm: p }, [...new Set(p.map(x => x.buffer))]); }
    else if (r instanceof Uint8Array) postMessage({ id, r }, [r.buffer]);
    else postMessage({ id, r });
  } catch (err) { postMessage({ id, err: err.message || String(err) }); }
};
