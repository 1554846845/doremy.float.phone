// Run locally. Output is private; never commit it or paste it into public logs.
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign','verify']);
const pub = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
const privateJwk = await crypto.subtle.exportKey('jwk',pair.privateKey);
console.log(`CLIENT_TOKEN=${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')}\nVAPID_PUBLIC_KEY=${pub}\nVAPID_PRIVATE_KEY=${privateJwk.d}`);
