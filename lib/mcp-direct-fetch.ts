/** Streamable HTTP transport. Never replay a possibly executed tool via a proxy. */
export async function directMcpFetch(
    url: string,
    options: { headers?: Record<string, string>; body?: Record<string, unknown>; signal?: AbortSignal; timeoutMs?: number },
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
    const controller = new AbortController();
    const abort = () => controller.abort(options.signal?.reason);
    if (options.signal?.aborted) abort();
    else options.signal?.addEventListener("abort", abort, { once: true });
    const timeoutMs = options.timeoutMs ?? 180_000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            method: "POST", headers: options.headers,
            body: options.body ? JSON.stringify(options.body) : undefined,
            signal: controller.signal,
            credentials: "omit",
        });
        const headers: Record<string, string> = {};
        for (const key of ["mcp-session-id", "www-authenticate"]) {
            const value = res.headers.get(key);
            if (value) headers[key] = value;
        }
        return { status: res.status, text: await readMcpResponseText(res, options.body), headers };
    } catch (error) {
        if (options.signal?.aborted) throw error;
        if (controller.signal.aborted) {
            throw new Error(`MCP 直连请求超时（${timeoutMs / 1000} 秒）。操作可能已执行，请先核对结果，避免重复回复或发布。`);
        }
        if (error instanceof TypeError) {
            throw new Error("MCP 直连失败：请检查网络、HTTPS 和本地服务 CORS。需放行当前站点 Origin、Authorization、Content-Type、MCP-Protocol-Version、Mcp-Session-Id，并暴露 Mcp-Session-Id。请求未自动改走代理；操作可能已执行，请先核对结果。");
        }
        throw error;
    } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", abort);
    }
}

/** Read only the matching JSON-RPC response; SSE connections may stay open. */
export async function readMcpResponseText(res: Response, body?: Record<string, unknown>): Promise<string> {
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
        // Notifications have no JSON-RPC response, even on a persistent SSE connection.
        if (res.ok && body?.id === undefined) {
            void res.body?.cancel().catch(() => {});
            return "";
        }
        if (!res.ok || !res.headers.get("content-type")?.includes("text/event-stream") || !res.body) {
            return await res.text();
        }
        reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
            const { done, value } = await reader.read();
            buffer += decoder.decode(value, { stream: !done });
            buffer = buffer.replace(/\r\n/g, "\n");
            let boundary: number;
            while ((boundary = buffer.indexOf("\n\n")) >= 0) {
                const event = buffer.slice(0, boundary);
                buffer = buffer.slice(boundary + 2);
                const data = event.split("\n").filter(line => line.startsWith("data:"))
                    .map(line => line.slice(5).replace(/^ /, "")).join("\n");
                if (!data) continue;
                try {
                    const message = JSON.parse(data);
                    if (message.id === body?.id && ("result" in message || "error" in message)) {
                        return data;
                    }
                } catch { /* Heartbeats and unrelated notifications are not responses. */ }
            }
            if (done) throw new Error("MCP SSE 流结束，但未返回本次请求的响应。");
        }
    } finally {
        void reader?.cancel().catch(() => {});
    }
}
