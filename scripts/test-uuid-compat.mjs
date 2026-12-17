import { strict as assert } from "node:assert";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { uuid, uuidBootstrap } from "../lib/uuid.ts";
const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const scripts = [uuidBootstrap(),readFileSync(new URL("../android-shell/app/src/main/assets/uuid-compat.js",import.meta.url),"utf8")];
for (const path of process.argv.slice(2)) {
  const html = readFileSync(path,"utf8");
  const match = html.match(/<script[^>]*id="uuid-compat"[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(match, path);
  scripts.push(match[1]);
}
for (const script of scripts) {
  const native = () => "native";
  for (const crypto of [undefined, {}, {randomUUID:null, getRandomValues: b => b.fill(255)}, {randomUUID:native}]) {
    const context = vm.createContext({crypto});
    vm.runInContext("window = globalThis;" + script, context);
    const method = context.crypto.randomUUID;
    vm.runInContext(script, context);
    assert.equal(context.crypto.randomUUID,method);
    if (crypto?.randomUUID === native) assert.equal(method,native);
    else if (crypto?.getRandomValues) assert.equal(method(),"ffffffff-ffff-4fff-bfff-ffffffffffff");
    else {
      const ids = new Set(Array.from({length:1000},()=>method()));
      assert.equal(ids.size,1000);
      for (const id of ids) assert.match(id,pattern);
    }
  }
}
const old = Object.getOwnPropertyDescriptor(globalThis,"crypto");
try {
  Object.defineProperty(globalThis,"crypto",{configurable:true,value:Object.freeze({})});
  assert.match(uuid(),pattern);
} finally { if (old) Object.defineProperty(globalThis,"crypto",old); else delete globalThis.crypto; }
console.log("UUID checks passed:",scripts.length,"bootstrap scripts and direct helper");
