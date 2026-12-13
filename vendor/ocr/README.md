# Offline text recognition

RUIBU ships these upstream files unchanged. The app loads only one WebAssembly build on demand. Language data is read locally and no CDN or OCR account is required.

- [Tesseract.js 6.0.1](https://www.npmjs.com/package/tesseract.js/v/6.0.1) provides `dist/worker.min.js` and its license notices. The adapter in `js/ocr.js` uses the [worker message protocol](https://github.com/naptha/tesseract.js/blob/v6.0.1/src/worker-script/index.js). Run `tests/ocr_smoke.py` when updating.
- [Tesseract.js Core 6.0.0](https://www.npmjs.com/package/tesseract.js-core/v/6.0.0) provides the LSTM builds `tesseract-core-lstm.wasm.js` and `tesseract-core-simd-lstm.wasm.js`.
- [Tesseract fast models 4.0.0](https://github.com/tesseract-ocr/tessdata_fast/tree/4.0.0) provide `chi_sim.traineddata` for Simplified Chinese and `eng.traineddata` for English.

These projects use the Apache License 2.0. See [LICENSE](LICENSE), [worker notices](worker.min.js.LICENSE.txt) and [additional third-party notices](THIRD_PARTY.txt). This software is based in part on the work of the Independent JPEG Group.
