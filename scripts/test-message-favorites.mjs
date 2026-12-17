import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import * as quotes from "../lib/message-favorites.ts";

const require = createRequire(import.meta.url);
function load(file, mocks, scope = {}) {
    const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const out = {};
    new Function("exports", "require", ...Object.keys(scope), code)(out, name => mocks[name] ?? require(name), ...Object.values(scope));
    return out;
}

const messages = ["user", "assistant", "user"].map((role, n) => ({
    role, id: String(n), sessionId: "s", createdAt: new Date().toISOString(), content: "原文" + n, status: "sent",
}));
const row = quotes.snapshot(messages, "c", "s", "1", "user");

test("snapshot preserves both anchors, excerpt, original author and collection direction", () => {
    assert.ok(quotes.isEntry(row));
    assert.equal(row.before, "我 · 原文0");
    assert.equal(row.after, "我 · 原文2");
    assert.equal(row.content, "原文1");
    assert.equal(quotes.snapshot(messages, "c", "other", "1", "user"), undefined);
    assert.equal(quotes.snapshot(messages, "c", "s", "1", "character"), undefined);
    for (const patch of [{ isRetracted: true }, { role: "tool" }, { mediaType: "tool_result" }, { content: "<hidden-system>秘密" }])
        assert.equal(quotes.canCollect({ ...messages[0], ...patch }), false);
});

test("a single turn consumes at most one valid action, including repeated tool rounds", () => {
    const saved = [];
    const parse = quotes.makeFavoriteAction([messages[0], messages[2]], m => saved.push(m.id));
    assert.equal(parse("嗯[拾句:9][拾句：2]"), "嗯");
    assert.equal(parse("好[拾句:1]"), "好");
    assert.deepEqual(saved, ["2"]);
});

test("prompt keeps the newest two quotes per side, bounded even for long text", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ ...row, collector: i % 2 ? "character" : "user",
        updatedAt: i + 1, content: "第" + i + "条" + "话".repeat(5000) }));
    const prompt = quotes.favoritePrompt(rows, [messages[0], messages[2]]);
    assert.ok(prompt.length <= 380);
    for (let i = 0; i < 10; i++) assert.equal(prompt.includes("第" + i + "条"), i >= 6);
    assert.ok(prompt.includes("[拾句:序号]"));
});

test("real file route and two IndexedDB cache adapters merge offline edits, deletion and account isolation", async t => {
    const dir = mkdtempSync(join(tmpdir(), "phone-favorites-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    let account = "alice";
    const { POST } = load("../app/api/message-favorites/route.ts", {
        "@/lib/server/account-auth": { getCurrentAccount: async () => account ? { id: account } : null },
        "@/lib/message-favorites": quotes,
    }, { process: { cwd: () => dir } });
    const send = (body, headers = {}) => POST(new Request("http://localhost/api/message-favorites", {
        method: "POST", headers: { "Content-Type": "application/json", ...headers }, body,
    }));
    const device = (cache = new Map()) => load("../lib/message-favorites-store.ts", {
        "./account-client": { loadActiveAccountId: () => account },
        "./kv-db": { kvGet: k => cache.get(k), kvSet: (k,v) => cache.set(k,v) },
        "./chat-storage": { loadChatMessages: () => messages, isReadingDiscussMessage: () => false },
        "./message-favorites": quotes,
    }, { window: new EventTarget(), fetch: (_, init) => send(init.body) });
    const cache = new Map();
    const a = device(cache), b = device();
    a.changeFavorite("c", "s", "1", "user");
    a.changeFavorite("c", "s", "0", "character");
    assert.ok(await a.syncFavorites("c"));
    assert.equal(device(cache).favoritesFor("c").length, 2);
    assert.ok(await b.syncFavorites("c"));
    assert.equal(b.favoritesFor("c").length, 2);
    b.changeFavorite("c", "s", "1", "user", true);
    await b.syncFavorites("c");
    await a.syncFavorites("c");
    assert.deepEqual(a.favoritesFor("c").map(r => r.messageId), ["0"]);
    assert.equal(a.favoritesFor("other").length, 0);
    account = "bob";
    await a.syncFavorites("c");
    assert.equal(a.favoritesFor("c").length, 0);
    assert.equal((await send(JSON.stringify({ accountId: "alice", characterId: "c", rows: [] }))).status, 400);
    assert.equal((await send(JSON.stringify({ accountId: "bob", characterId: "x", rows: [row] }))).status, 400);
    assert.equal((await send("{}", { "sec-fetch-site": "cross-site" })).status, 403);
    account = "";
    assert.equal((await send("{}")).status, 401);
});
