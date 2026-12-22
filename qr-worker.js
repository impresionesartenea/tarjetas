/* Lector de QR en un hilo aparte (zxing-cpp en WebAssembly): la cámara no se atasca mientras se analiza cada imagen. */
importScripts("zxing.js");
ZXingWASM.prepareZXingModule({ overrides: { locateFile: (f) => f }, fireImmediately: true })
  .then(() => postMessage({ ready: true }), (e) => postMessage({ fail: String(e) }));
const OPTS = { formats: ["QRCode"], maxNumberOfSymbols: 1, tryInvert: false, tryRotate: false, tryHarder: true, tryDownscale: true };
onmessage = async ({ data: { id, buf, w, h } }) => {
  let text = "";
  try { text = (await ZXingWASM.readBarcodes(new ImageData(new Uint8ClampedArray(buf), w, h), OPTS))[0]?.text || ""; } catch { /* siguiente imagen */ }
  postMessage({ id, text });
};
