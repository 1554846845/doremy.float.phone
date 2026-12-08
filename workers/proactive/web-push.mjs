// Adapted from this project Supabase Edge implementation; Web Crypto only.
function b64urlToBytes(value) {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
    const raw = atob(padded);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1)
        out[i] = raw.charCodeAt(i);
    return out;
}
function bytesToB64url(bytes) {
    let raw = "";
    for (const b of bytes)
        raw += String.fromCharCode(b);
    return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function concatBytes(...parts) {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}
const utf8 = (value) => new TextEncoder().encode(value);
async function hkdf(salt, ikm, info, length) {
    const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: salt, info: info }, key, length * 8);
    return new Uint8Array(bits);
}
async function encryptWebPushPayload(p256dhB64, authB64, payload) {
    const uaPublic = b64urlToBytes(p256dhB64);
    const authSecret = b64urlToBytes(authB64);
    const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, ephemeral.privateKey, 256));
    const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
    const ikm = await hkdf(authSecret, ecdh, concatBytes(utf8("WebPush: info\0"), uaPublic, asPublic), 32);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
    const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
    const plaintext = concatBytes(utf8(payload), new Uint8Array([2]));
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext));
    // aes128gcm 头：salt(16) + rs(4, 4096) + idlen(1) + as_public(65)
    const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
    header.set(salt, 0);
    new DataView(header.buffer).setUint32(16, 4096);
    header[20] = asPublic.length;
    header.set(asPublic, 21);
    return concatBytes(header, ciphertext);
}
async function buildVapidAuth(endpoint, subject, publicKeyB64, privateKeyB64) {
    const pub = b64urlToBytes(publicKeyB64);
    const jwk = {
        kty: "EC",
        crv: "P-256",
        d: privateKeyB64,
        x: bytesToB64url(pub.slice(1, 33)),
        y: bytesToB64url(pub.slice(33, 65)),
    };
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const header = bytesToB64url(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    const claims = bytesToB64url(utf8(JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: subject,
    })));
    const signingInput = `${header}.${claims}`;
    const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(signingInput)));
    return `vapid t=${signingInput}.${bytesToB64url(signature)}, k=${publicKeyB64}`;
}
/** 发送一条 Web Push；返回 HTTP 状态码（201=成功，404/410=订阅失效）。 */
export async function sendWebPushRaw(sub, payload, vapid, ttl) {
    const body = await encryptWebPushPayload(sub.p256dh, sub.auth, payload);
    const authorization = await buildVapidAuth(sub.endpoint, vapid.subject, vapid.publicKey, vapid.privateKey);
    const response = await fetch(sub.endpoint, {
        redirect: "manual", signal: AbortSignal.timeout(10000),
        method: "POST",
        headers: {
            Authorization: authorization,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: String(ttl),
            Urgency: "high",
        },
        body: body,
    });
    await response.text().catch(() => "");
    return response.status;
}
