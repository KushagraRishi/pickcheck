// Reads a barcode from an image or from the camera.
// Uses the browser's own BarcodeDetector where there is one, and a small
// WebAssembly decoder (zxing-wasm) everywhere else. Nothing leaves the page.

export interface Decoded {
  text: string;
  format: string;
  engine: "browser" | "zxing";
}

interface NativeDetector {
  detect(source: ImageBitmapSource): Promise<{ rawValue: string; format: string }[]>;
}
declare const BarcodeDetector: {
  new (options?: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
};

const WANTED = ["data_matrix", "upc_a", "ean_13", "code_128", "itf"];
let native: Promise<NativeDetector | null> | null = null;
function nativeDetector(): Promise<NativeDetector | null> {
  native ??= (async () => {
    if (typeof BarcodeDetector === "undefined") return null;
    try {
      const supported = await BarcodeDetector.getSupportedFormats();
      // Only use it when it can read the 2D code on vials.
      if (!supported.includes("data_matrix")) return null;
      return new BarcodeDetector({ formats: WANTED.filter((f) => supported.includes(f)) });
    } catch {
      return null;
    }
  })();
  return native;
}

type Zxing = typeof import("zxing-wasm/reader");
let zxing: Promise<Zxing> | null = null;
function loadZxing(): Promise<Zxing> {
  zxing ??= (async () => {
    const [mod, wasm] = await Promise.all([import("zxing-wasm/reader"), import("zxing-wasm/reader/zxing_reader.wasm?url")]);
    // Serve the decoder from this site, not from a CDN.
    mod.prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasm.default : prefix + path) } });
    return mod;
  })();
  return zxing;
}

const ZXING_FORMATS = ["DataMatrix", "UPC-A", "EAN-13", "Code128", "ITF"] as const;

/** Decodes the first barcode in an image file or a video frame. */
export async function decode(source: Blob | ImageData, preferZxing = false): Promise<Decoded | null> {
  if (!preferZxing) {
    const det = await nativeDetector();
    if (det) {
      try {
        const bitmap = source instanceof Blob ? await createImageBitmap(source) : source;
        const found = await det.detect(bitmap);
        if (found[0]?.rawValue) return { text: found[0].rawValue, format: found[0].format, engine: "browser" };
      } catch {
        // Fall through to the WebAssembly decoder.
      }
    }
  }
  const z = await loadZxing();
  const results = await z.readBarcodes(source, { formats: [...ZXING_FORMATS], tryHarder: true, textMode: "Plain", maxNumberOfSymbols: 1 });
  const r = results[0];
  if (!r || !r.text) return null;
  return { text: r.text, format: r.format, engine: "zxing" };
}

export interface CameraSession {
  stop(): void;
}

/** Starts the back camera in the given video element and calls onFound for the first barcode seen. */
export async function startCamera(video: HTMLVideoElement, onFound: (d: Decoded) => void): Promise<CameraSession> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot open the camera.");
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
  video.srcObject = stream;
  video.setAttribute("playsinline", "");
  await video.play();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  let live = true;
  const tick = async () => {
    if (!live) return;
    if (video.videoWidth > 0) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0);
      try {
        const found = await decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
        if (found && live) {
          onFound(found);
          return;
        }
      } catch {
        // Keep trying on the next frame.
      }
    }
    setTimeout(tick, 250);
  };
  tick();
  return {
    stop() {
      live = false;
      for (const t of stream.getTracks()) t.stop();
      video.srcObject = null;
    },
  };
}
