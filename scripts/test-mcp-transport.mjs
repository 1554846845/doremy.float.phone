import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const transport = await readFile("lib/mcp-direct-fetch.ts", "utf8");
const compiled = ts.transpileModule(transport, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = { exports: {} };
new Function("module", "exports", compiled)(loaded, loaded.exports);
const { directMcpFetch } = loaded.exports;
const realFetch = globalThis.fetch;
const encoder = new TextEncoder();
try {
    let cancelled = false;
    globalThis.fetch = async () => new Response(new ReadableStream({
        start(c) {
            // Split CRLF across chunks; an unrelated response must be ignored.
            c.enqueue(encoder.encode('data: {"id":2,"result":{}}\r'));
            c.enqueue(encoder.encode('\n\r\ndata: {"id":1,\r\ndata: "result":{"ok":true}}\r\n\r\n'));
            // Keep the stream open, as a real MCP endpoint may do.
        },
        cancel() { cancelled = true; },
    }), { headers: { "Content-Type": "text/event-stream", "Mcp-Session-Id": "session" } });
    const response = await directMcpFetch("https://mcp.test/mcp", { body: { id: 1 }, timeoutMs: 100 });
    assert.deepEqual(JSON.parse(response.text), { id: 1, result: { ok: true } });
    assert.equal(response.headers["mcp-session-id"], "session");
    assert.equal(cancelled, true, "the stream must close once our response arrives");

    globalThis.fetch = async () => new Response(new ReadableStream({}), { headers: { "Content-Type": "text/event-stream" } });
    assert.equal((await directMcpFetch("https://mcp.test/mcp", { body: { method: "notifications/initialized" }, timeoutMs: 50 })).text, "");

    let requests = 0;
    globalThis.fetch = async () => { requests++; throw new TypeError("Failed to fetch"); };
    await assert.rejects(directMcpFetch("https://mcp.test/mcp", { body: { id: 1 } }), /CORS/);
    assert.equal(requests, 1);

    // A stalled response body must also obey the deadline.
    globalThis.fetch = async (_url, { signal }) => new Response(new ReadableStream({
        start(c) { signal.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError"))); },
    }));
    await assert.rejects(directMcpFetch("https://mcp.test/mcp", { body: { id: 1 }, timeoutMs: 20 }), /直连请求超时/);
    const controller = new AbortController();
    const pending = directMcpFetch("https://mcp.test/mcp", { body: { id: 1 }, signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });

    // Exercise the production routing function, with transports stubbed.
    const source = ts.createSourceFile("executor.ts", await readFile("lib/tool-executor.ts", "utf8"), ts.ScriptTarget.Latest, true);
    const requestFunction = source.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === "mcpRequest");
    const requestCode = ts.transpileModule(requestFunction.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    let proxies = 0;
    const request = new Function("directMcpFetch", "proxyFetch", `
        const MCP_PROTOCOL_VERSION = "2025-03-26"; let _mcpRequestId = 1;
        const throwIfAborted = () => {};
        ${requestCode}
        return mcpRequest;
    `)(async () => { throw new Error("CORS"); }, async () => { proxies++; });
    await assert.rejects(request("https://mcp.test/mcp", "tools/call", {}, {}, false, false, undefined, true), /CORS/);
    assert.equal(proxies, 0, "direct failures must never replay comments via the cloud");
    await assert.rejects(request("https://mcp.test/sse", "tools/call", {}, {}, false, true, undefined, true), /Streamable HTTP/);
    assert.equal(proxies, 0, "legacy SSE in direct mode must not silently use the proxy");

    const routeCode = ts.transpileModule(await readFile("app/api/tool-proxy/route.ts", "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    class NextResponse extends Response {
        static json(value, init) { return new NextResponse(JSON.stringify(value), init); }
    }
    const route = { exports: {} };
    new Function("module", "exports", "require", routeCode)(route, route.exports, name => {
        if (name === "next/server") return { NextResponse };
        if (name === "undici") return { ProxyAgent: class {}, fetch: (...args) => globalThis.fetch(...args) };
        if (name === "@/lib/mcp-direct-fetch") return loaded.exports;
        throw new Error(`Unexpected import ${name}`);
    });
    assert.equal(route.exports.maxDuration, 300);
    const req = timeoutMs => ({ json: async () => ({ url: "https://mcp.test/mcp", method: "POST", body: { jsonrpc: "2.0", id: 5 }, timeoutMs }) });
    globalThis.fetch = async () => new Response(new ReadableStream({ start(c) {
        c.enqueue(encoder.encode('data: {"id":5,"result":{"ok":true}}\n\n'));
    } }), { headers: { "Content-Type": "text/event-stream" } });
    const proxyResponse = await route.exports.POST(req(2000));
    assert.equal(proxyResponse.headers.get("content-type"), "application/json");
    assert.deepEqual(await proxyResponse.json(), { id: 5, result: { ok: true } });
    globalThis.fetch = async (_url, { signal }) => new Response(new ReadableStream({
        start(c) { signal.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError"))); },
    }));
    const timedOut = await route.exports.POST(req(1000));
    assert.equal(timedOut.status, 504);
    assert.match((await timedOut.json()).error, /1 秒/);
    console.log("MCP transport regression tests passed.");
} finally {
    globalThis.fetch = realFetch;
}
