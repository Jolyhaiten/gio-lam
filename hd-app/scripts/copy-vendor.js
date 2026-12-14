// Copies the ONNX Runtime Web files the app loads into www/vendor.
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'dist');
const dst = path.join(__dirname, '..', 'www', 'vendor');
fs.mkdirSync(dst, { recursive: true });
for (const f of ['ort.webgpu.min.js', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) {
  fs.copyFileSync(path.join(src, f), path.join(dst, f));
  console.log('copied', f);
}
