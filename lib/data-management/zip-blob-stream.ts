import type JSZip from "jszip";

type Worker = {
  isPaused: boolean;
  isFinished: boolean;
  resume(): boolean;
  push(chunk: { data: Uint8Array; meta: { percent: number } }): void;
  end(): boolean;
  error(error: Error): boolean;
  cleanUp(): void;
};

// JSZip 3.10.1's public Blob input eagerly reads every entry via FileReader.
// Use its streaming worker protocol to read one 256KB slice at a time instead.
// Derive the worker prototype from THIS zip instance: the browser distribution
// and Node source have different constructors, so importing an internal class
// separately would fail instanceof checks in production browser bundles.
export function addBlobToZip(zip: JSZip, name: string, blob: Blob, compression: "STORE" | "DEFLATE" = "DEFLATE"): void {
  zip.file(name, "", { binary: true, compression });
  const entry = zip.file(name)! as unknown as { _data: Worker; _dataBinary: boolean; options: { compression: string }; _decompressWorker(): Worker };
  const seed = entry._decompressWorker();
  const basePrototype = Object.getPrototypeOf(Object.getPrototypeOf(seed));
  // Copy initial stream state, skipping DataWorker's eager data-promise callbacks.
  const worker = Object.assign(Object.create(basePrototype), seed) as Worker;
  let source: Blob | null = blob;
  let offset = 0;
  let pumping = false;
  const resume = worker.resume.bind(worker);
  const cleanUp = worker.cleanUp.bind(worker);
  worker.cleanUp = () => { source = null; cleanUp(); };
  const pump = async () => {
    pumping = true;
    try {
      while (!worker.isPaused && !worker.isFinished && source) {
        if (offset >= source.size) { worker.end(); break; }
        const end = Math.min(source.size, offset + 256 * 1024);
        const data = new Uint8Array(await source.slice(offset, end).arrayBuffer());
        // If paused during the read, discard this slice and reread on resume.
        if (worker.isFinished || worker.isPaused || !source) break;
        offset = end;
        worker.push({ data, meta: { percent: end / source.size * 100 } });
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    } catch (error) { worker.error(error instanceof Error ? error : new Error(String(error))); }
    finally { pumping = false; }
  };
  worker.resume = () => {
    if (!resume()) return false;
    if (!pumping) void pump();
    return true;
  };
  // fileAdd normalizes the empty seed to STORE; restore the desired codec.
  entry.options.compression = compression;
  entry._data = worker;
  entry._dataBinary = true;
}
