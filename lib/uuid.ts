// Keep this function self-contained: the server embeds it before any client bundle runs.
export function fallbackUUID(): `${string}-${string}-${string}-${string}-${string}` {
    const bytes = new Uint8Array(16);
    if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
    else {
        // Legacy WebViews only. For local identifiers, never authentication secrets.
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

export function uuid() {
    const api = globalThis.crypto;
    return typeof api?.randomUUID === "function" ? api.randomUUID() : fallbackUUID();
}

export function uuidBootstrap() {
    return `(function(g){try{var c=g.crypto||(g.crypto={});if(typeof c.randomUUID!=="function")Object.defineProperty(c,"randomUUID",{configurable:true,writable:true,value:${fallbackUUID.toString()}})}catch(e){}})(window);`;
}
