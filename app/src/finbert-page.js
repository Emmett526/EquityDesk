// FinBERT runner (hidden window, WASM, no network)
import { pipeline, env } from '../vendor/ai/transformers.min.js';

env.allowRemoteModels = false; env.allowLocalModels = true; env.useBrowserCache = false; env.useWasmCache = false;
env.localModelPath = 'eqai://app/model/';
const ort = env.backends.onnx;
ort.wasm.wasmPaths = { mjs: 'eqai://app/vendor/ai/ort-wasm-simd-threaded.jsep.mjs', wasm: 'eqai://app/vendor/ai/ort-wasm-simd-threaded.jsep.wasm' };
// threads only when the page is cross-origin isolated
ort.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) >> 1)) : 1;

const ORDER = ['positive', 'negative', 'neutral'];
let clf = null;
// load model
try {
  clf = await pipeline('text-classification', 'finbert', { device: 'wasm', dtype: 'q8' });
  window.fb.reply({ id: 0, out: 'ready' });
} catch (e) { window.fb.reply({ id: 0, error: 'FinBERT could not load: ' + (e && e.message || e) }); }

// score: [pos, neg, neu] per headline
window.fb.onJob(async ({ id, texts }) => {
  try {
    const res = await clf(texts, { top_k: 3 });
    const rows = texts.length === 1 && res.length && !Array.isArray(res[0]) ? [res] : res;
    const out = rows.map(r => ORDER.map(l => { const x = (Array.isArray(r) ? r : [r]).find(o => String(o.label).toLowerCase() === l); return x ? x.score : 0; }));
    window.fb.reply({ id, out });
  } catch (e) { window.fb.reply({ id, error: String(e && e.message || e) }); }
});
