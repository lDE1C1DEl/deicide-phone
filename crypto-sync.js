/* DEICIDE phone <-> core wire format. Mirrors phone_sync.py exactly.
   AES-256-GCM, optional gzip, split into <=2200-byte parts so every ntfy message stays under 4096 bytes. */
(function (root) {
  "use strict";
  const PART = 2200;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const subtle = (root.crypto || require("node:crypto").webcrypto).subtle;
  const rnd = (n) => (root.crypto || require("node:crypto").webcrypto).getRandomValues(new Uint8Array(n));

  function b64u(buf) {
    const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function unb64u(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "=";
    const bin = atob(s), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out;
  }
  const keyCache = {};
  async function getKey(k) { return keyCache[k] || (keyCache[k] = await subtle.importKey("raw", unb64u(k), "AES-GCM", false, ["encrypt", "decrypt"])); }
  async function pipe(bytes, stream) {
    const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
    return new Uint8Array(await out.arrayBuffer());
  }
  const canZip = typeof CompressionStream !== "undefined";
  const gzip = (b) => pipe(b, new CompressionStream("gzip"));
  const gunzip = (b) => pipe(b, new DecompressionStream("gzip"));
  function concat(a, b) { const o = new Uint8Array(a.length + b.length); o.set(a, 0); o.set(b, a.length); return o; }

  async function buildMessages(keyB64, obj) {
    const key = await getKey(keyB64);
    const raw = enc.encode(JSON.stringify(obj));
    let flag = 0, body = raw;
    if (canZip) { try { const z = await gzip(raw); if (z.length < raw.length) { flag = 1; body = z; } } catch (e) {} }
    const payload = concat(new Uint8Array([flag]), body);
    const id = b64u(rnd(7)), n = Math.max(1, Math.ceil(payload.length / PART)), out = [];
    for (let i = 0; i < n; i++) {
      const nonce = rnd(12);
      const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: enc.encode(`${id}|${i}|${n}`) }, key, payload.slice(i * PART, (i + 1) * PART)));
      out.push(JSON.stringify({ v: 1, id, i, n, c: b64u(concat(nonce, ct)) }));
    }
    return out;
  }

  class Assembler {
    constructor(keyB64) { this.k = keyB64; this.parts = {}; }
    async feed(body) {
      let m; try { m = JSON.parse(body); } catch (e) { return null; }
      if (!m || m.v !== 1 || !(m.i >= 0 && m.i < m.n && m.n <= 64)) return null;
      let part;
      try {
        const c = unb64u(m.c);
        part = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: c.slice(0, 12), additionalData: enc.encode(`${m.id}|${m.i}|${m.n}`) }, await getKey(this.k), c.slice(12)));
      } catch (e) { return null; }            // wrong key or tampered
      const now = Date.now();
      for (const k in this.parts) if (now - this.parts[k].ts > 1800000) delete this.parts[k];
      const slot = this.parts[m.id] || (this.parts[m.id] = { n: m.n, p: {}, ts: now });
      slot.p[m.i] = part;
      if (Object.keys(slot.p).length < slot.n) return null;
      delete this.parts[m.id];
      let all = new Uint8Array(0); for (let i = 0; i < slot.n; i++) all = concat(all, slot.p[i]);
      try {
        const data = all[0] === 1 ? await gunzip(all.slice(1)) : all.slice(1);
        return JSON.parse(dec.decode(data));
      } catch (e) { return null; }
    }
  }

  const api = { b64u, unb64u, buildMessages, Assembler, PART };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.DCrypto = api;
})(typeof self !== "undefined" ? self : globalThis);
