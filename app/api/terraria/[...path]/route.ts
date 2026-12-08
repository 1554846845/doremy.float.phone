import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UPSTREAM = "https://xhs-pc.taild99c75.ts.net/terraria";

async function proxy(request: NextRequest, path: string[]) {
  const target = `${UPSTREAM}/${path.join("/")}${request.nextUrl.search}`;
  const headers = new Headers();
  const token = request.headers.get("x-terraria-token");
  if (token) headers.set("x-terraria-token", token);
  headers.set("accept", request.headers.get("accept") || "application/json");

  let body: ArrayBuffer | undefined;
  if (request.method !== "GET" && request.method !== "HEAD") {
    body = await request.arrayBuffer();
    const contentType = request.headers.get("content-type");
    if (contentType) headers.set("content-type", contentType);
  }

  try {
    const response = await fetch(target, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    const out = new Headers();
    out.set("content-type", response.headers.get("content-type") || "application/json; charset=utf-8");
    out.set("cache-control", "no-store");
    out.set("access-control-allow-origin", "*");
    out.set("access-control-allow-headers", "content-type, x-terraria-token");
    out.set("access-control-allow-methods", "GET, POST, OPTIONS");
    return new Response(response.body, { status: response.status, headers: out });
  } catch (error) {
    const message = error instanceof Error ? error.message : "upstream unavailable";
    return Response.json(
      { ok: false, error: `relay proxy: ${message}` },
      { status: 502, headers: { "cache-control": "no-store" } }
    );
  }
}

export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return proxy(request, path);
}

export async function POST(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return proxy(request, path);
}

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type, x-terraria-token",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-max-age": "600",
    },
  });
}
