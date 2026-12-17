import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getCurrentAccount } from "@/lib/server/account-auth";
import { isEntry, mergeEntries, type Entry } from "@/lib/message-favorites";

export const runtime = "nodejs";

export async function POST(request: Request) {
    if (!request.headers.get("content-type")?.startsWith("application/json") ||
        request.headers.get("sec-fetch-site") === "cross-site") return new Response(null, { status: 403 });
    const account = await getCurrentAccount(request);
    if (!account) return new Response(null, { status: 401 });
    const body = await request.json().catch(() => null);
    const id = body?.characterId;
    if (body?.accountId !== account.id || typeof id !== "string" || !id || id.length > 512 ||
        !Array.isArray(body.rows) || !body.rows.every((r: unknown) => isEntry(r) && r.characterId === id))
        return new Response(null, { status: 400 });

    // The self-hosted web service runs one Node process with a persistent /phone/data volume.
    // Keep read/merge/rename together without an await between them.
    const dir = join(process.cwd(), "data", "message-favorites");
    const file = join(dir, createHash("sha256").update(JSON.stringify([account.id, id])).digest("hex") + ".json");
    const previous: Entry[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
    const rows = mergeEntries(previous, body.rows);
    if (rows.some((row, i) => row.updatedAt !== previous[i]?.updatedAt || row.deleted !== previous[i]?.deleted)) {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const tmp = file + "." + randomUUID();
        writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600 });
        renameSync(tmp, file);
    }
    return Response.json({ rows }, { headers: { "Cache-Control": "no-store" } });
}
