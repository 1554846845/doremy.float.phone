import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import JSZip from "jszip";
const require = createRequire(import.meta.url);
function compile(file, overrides = {}) {
  const result = { exports: {} };
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function("require", "module", "exports", js)(id => overrides[id] ?? require(id), result, result.exports);
  return result.exports;
}
const { addBlobToZip } = compile("lib/data-management/zip-blob-stream.ts");
let reads = 0;
class ObservedBlob extends Blob {
  slice(...args) {
    const chunk = super.slice(...args);
    assert.ok(chunk.size <= 256 * 1024);
    const read = chunk.arrayBuffer.bind(chunk);
    chunk.arrayBuffer = () => { reads++; return read(); };
    return chunk;
  }
}
const zip = new JSZip();
const bytes = new Uint8Array(3 * 1024 * 1024 + 17).map((_, i) => i % 251);
addBlobToZip(zip, "media/file.bin", new ObservedBlob([bytes]), "STORE");
addBlobToZip(zip, "modules/settings.json", new Blob([JSON.stringify({ hello: "你好" })]));
assert.equal(zip.file("modules/settings.json").options.compression, "DEFLATE");
assert.equal(reads, 0, "ZIP inputs must remain lazy before generation");
const output = await zip.generateAsync({ type: "uint8array", streamFiles: true, compression: "DEFLATE" });
const restored = await JSZip.loadAsync(output, { checkCRC32: true });
assert.deepEqual(await restored.file("media/file.bin").async("uint8array"), bytes);
assert.equal(JSON.parse(await restored.file("modules/settings.json").async("string")).hello, "你好");
assert.equal(reads, 13);
console.log("PASS ZIP lazy chunk reads + Unicode/media round-trip with CRC");
const BrowserZip = require("jszip/dist/jszip.min.js");
const browserZip = new BrowserZip();
addBlobToZip(browserZip, "browser.txt", new Blob(["生产浏览器构建"]));
const browserOutput = await browserZip.generateAsync({ type: "uint8array", streamFiles: true });
assert.equal(await (await JSZip.loadAsync(browserOutput, { checkCRC32: true })).file("browser.txt").async("string"), "生产浏览器构建");
console.log("PASS browser JSZip distribution worker compatibility");

const notices = [];
let currentDialog;
class Element {
  children = []; textContent = ""; style = {}; handlers = {};
  constructor(tag) { this.tag = tag; }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.append(child); }
  setAttribute() {}
  addEventListener(name, callback) { this.handlers[name] = callback; }
  showModal() { currentDialog = this; }
  close() {}
  remove() {}
  click() { this.onclick?.(); }
}
globalThis.document = { createElement: tag => new Element(tag), body: new Element("body") };
globalThis.CustomEvent = class { constructor(name, options) { this.type = name; this.detail = options.detail; } };
globalThis.window = { dispatchEvent: event => notices.push(event.detail), location: { href: "https://phone.test" } };
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "Android Chrome/130" } });
const api = compile("lib/download-utils.ts", { "./shell-detect": { isShellEnvironment: () => Boolean(window.AndroidShell) } });
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
function click(label) {
  const el = currentDialog.children.find(child => child.tag === "button" && child.textContent.includes(label));
  assert.ok(el, `Missing button ${label}`); el.click();
}
let chunks = [], finished = false;
window.AndroidShell = {
  requestSaveDocument: () => "saf-token", getSaveDocumentState: () => "ready",
  beginChunkedFile: () => { throw Error("SAF must take priority"); },
  appendChunkedFile: (token, data) => { assert.equal(token, "saf-token"); chunks.push(Buffer.from(data, "base64")); return true; },
  finishChunkedFile: () => { finished = true; return true; },
};
assert.equal(api.isFloatShell(), true, "Standard Chrome UA must recognize injected native bridge");
let saving = api.downloadFile(new Blob([bytes]), "聊天文件.bin");
click("选择保存位置"); await saving;
assert.equal(chunks.length, 2); assert.equal(finished, true);
assert.deepEqual(Buffer.concat(chunks), Buffer.from(bytes));
console.log("PASS standard Chrome UA native SAF + bounded bridge chunks");

let aborted = false;
window.AndroidShell.finishChunkedFile = () => false;
window.AndroidShell.abortChunkedFile = () => { aborted = true; };
saving = api.downloadFile(new Blob(["failed write"]), "failed.txt");
click("选择保存位置"); await tick();
assert.equal(aborted, true);
assert.match(currentDialog.children[2].textContent, /写入完成失败/);
const failedCancel = assert.rejects(saving, { name: "AbortError" }); click("取消"); await failedCancel;
console.log("PASS failed native finalization cleans up and preserves retry options");

window.AndroidShell.getSaveDocumentState = () => "cancelled";
window.AndroidShell.cancelSaveDocument = () => {};
saving = api.downloadFile(new Blob(["hello"]), "cancel.txt");
click("选择保存位置"); await tick();
assert.match(currentDialog.children[2].textContent, /已取消/);
const rejection = assert.rejects(saving, { name: "AbortError" }); click("取消"); await rejection;
console.log("PASS native cancellation retains file for retry; explicit cancel rejects");

delete window.AndroidShell;
let written = 0, closed = false;
window.showSaveFilePicker = async () => ({ createWritable: async () => ({
  write: async blob => { assert.ok(blob.size <= 2 * 1024 * 1024); written += blob.size; },
  close: async () => { closed = true; }, abort: async () => {},
}) });
saving = api.downloadFile(new Blob([bytes]), "browser.bin"); click("选择保存位置"); await saving;
assert.equal(written, bytes.length); assert.equal(closed, true);
console.log("PASS browser save picker writes chunks and awaits close");

delete window.showSaveFilePicker;
let shared;
navigator.canShare = () => true;
navigator.share = async data => { shared = data.files[0]; };
saving = api.downloadFile(new Blob(["你好"]), "分享.txt"); click("系统分享"); await saving;
assert.equal(shared.name, "分享.txt"); assert.equal(await shared.text(), "你好");
console.log("PASS Android file share fallback");

await assert.rejects(api.withFileTimeout(new Promise(() => {}), 5), /超时/);
console.log("PASS stalled I/O timeout");

// Cursor fixture exercises the real exporter at exact and partial batch boundaries.
const { exportSource } = compile("lib/data-management/idb.ts", {
  "./serializers": { serializeValue: async value => structuredClone(value) },
  "../kv-db": {},
});
globalThis.IDBKeyRange = { lowerBound: key => ({ after: key }) };
for (const count of [0, 128, 256, 301]) {
  const input = Array.from({ length: count }, (_, key) => ({ key, value: { text: `record-${key}` } }));
  let transactions = 0, closedDb = false;
  const db = {
    objectStoreNames: ["messages"], close: () => { closedDb = true; },
    transaction() {
      transactions++;
      const tx = { objectStore: () => ({
        indexNames: [], keyPath: null, autoIncrement: false,
        openCursor(range) {
          let index = range ? range.after + 1 : 0;
          const request = {};
          const next = () => queueMicrotask(() => {
            let continued = false;
            const record = input[index];
            request.result = record ? { primaryKey: record.key, value: record.value,
              continue: () => { continued = true; index++; next(); },
            } : null;
            request.onsuccess?.();
            if (!continued) queueMicrotask(() => tx.oncomplete?.());
          });
          next(); return request;
        },
      }) };
      return tx;
    },
  };
  globalThis.indexedDB = { open: () => {
    const request = { result: db }; queueMicrotask(() => request.onsuccess()); return request;
  } };
  const result = await exportSource({ type: "indexeddb", dbName: "file-save-fixture", stores: ["messages"] });
  assert.deepEqual(result.stores[0].records, input);
  assert.equal(closedDb, true);
  assert.equal(transactions, 2 + Math.floor(count / 128));
}
console.log("PASS IndexedDB bounded cursor batches: 0/128/256/301 records without omissions");

const realTimeout = globalThis.setTimeout;
const realCreateUrl = URL.createObjectURL;
const realRevokeUrl = URL.revokeObjectURL;
let cleanup;
URL.createObjectURL = () => "blob:test-download";
URL.revokeObjectURL = url => assert.equal(url, "blob:test-download");
globalThis.setTimeout = (callback, milliseconds, ...args) => {
  if (milliseconds === 60_000) { cleanup = callback; return 0; }
  return realTimeout(callback, milliseconds, ...args);
};
try {
  await api.downloadFile(new Blob(["fallback"]), "fallback.txt", { traditionalDownloadOnly: true });
  assert.match(notices.at(-1).message, /已触发浏览器下载/);
  assert.equal(notices.at(-1).kind, "info");
  assert.equal(typeof cleanup, "function"); cleanup();
} finally {
  globalThis.setTimeout = realTimeout; URL.createObjectURL = realCreateUrl; URL.revokeObjectURL = realRevokeUrl;
}
console.log("PASS traditional download fallback reports initiation and releases Blob URL");
