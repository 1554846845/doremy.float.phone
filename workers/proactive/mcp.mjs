// Streamable HTTP MCP. No browser bridge or local stdio processes in Workers.
export async function callReadTool(env, name, args) {
  const allowed = (env.MCP_READ_TOOLS || "").split(",").map(x => x.trim()).filter(Boolean);
  if (name !== null && !allowed.includes(name)) throw new Error("MCP tool is not allowlisted");
  const url = new URL(env.MCP_URL);
  if (url.protocol !== "https:" || /^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(url.hostname)) throw new Error("MCP requires a public HTTPS endpoint");
  const deadline = AbortSignal.timeout(name === "get_feed_detail" ? 150000 : name === "list_notifications" ? 90000 : 45000);
  let session = "";
  async function rpc(method, params, id) {
    const r = await fetch(url, { method: "POST", redirect: "manual", signal: deadline, headers: {
      "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2024-11-05",
      ...(env.MCP_TOKEN ? { Authorization: `Bearer ${env.MCP_TOKEN}` } : {}),
      ...(session ? { "Mcp-Session-Id": session } : {}),
    }, body: JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params }) });
    if (!r.ok) throw new Error(`MCP HTTP ${r.status}`);
    session = r.headers.get("Mcp-Session-Id") || session;
    if (id === undefined) { await r.body?.cancel(); return; }
    // Bound streaming responses: an SSE server may keep the connection open forever.
    const reader = r.body.getReader(); const decoder = new TextDecoder(); let text = "";
    try {
      while (text.length < (name === "get_feed_detail" && env.rawNotifications ? 4000000 : 512000)) {
        const part = await reader.read();
        if (part.done) break;
        text += decoder.decode(part.value, { stream: true });
        try { const v = JSON.parse(text); if (v.id === id) return v; } catch {}
        for (const line of text.split(/\r?\n/)) {
          if (!line.startsWith("data:")) continue;
          try { const v = JSON.parse(line.slice(5)); if (v.id === id) return v; } catch {}
        }
      }
      throw new Error("MCP returned no bounded JSON-RPC response");
    } finally { await reader.cancel().catch(() => {}); }
  }
  await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "float-proactive", version: "1.0" } }, 1);
  await rpc("notifications/initialized", {});
  try {
    if (name === null) {
      const result = await rpc("tools/list", {}, 2);
      if (result.error) throw new Error("MCP discovery failed");
      return JSON.stringify((result.result?.tools || []).filter(t => allowed.includes(t.name)).map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))).slice(0,12000);
    }
    const result = await rpc("tools/call", { name, arguments: args || {} }, 2);
    if (result.error || result.result?.isError) throw new Error("MCP tool failed");
    if (env.rawNotifications) return result.result;
    return JSON.stringify(result.result).slice(0, 12000);
  } finally {
    if (session) await fetch(url, { method: "DELETE", redirect: "manual", signal: AbortSignal.timeout(3000), headers: { "Mcp-Session-Id": session, ...(env.MCP_TOKEN ? { Authorization: `Bearer ${env.MCP_TOKEN}` } : {}) } }).catch(() => {});
  }
}
