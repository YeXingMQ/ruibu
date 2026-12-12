Mozilla PDF.js, npm package [pdfjs-dist 6.5.438](https://www.npmjs.com/package/pdfjs-dist/v/6.5.438), under the Apache License 2.0. See LICENSE and asset-specific licenses in each subdirectory.

The browser modules are the unmodified legacy/build/pdf.min.mjs and legacy/build/pdf.worker.min.mjs renamed to .js for the bundled local HTTP servers. cmaps, standard_fonts, iccs and the image codecs in wasm are served locally. The application does not use the PDF scripting sandbox.
