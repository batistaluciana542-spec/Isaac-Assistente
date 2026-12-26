// Web Push sem dependências: VAPID (ES256) + push SEM conteúdo. O service worker busca o texto no servidor ao receber o toque.
import { createHash, createPrivateKey, createPublicKey, createSign, createVerify, generateKeyPairSync } from "node:crypto";

const b64u = buf => Buffer.from(buf).toString("base64url");

export function generateVapid() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pj = privateKey.export({ format: "jwk" });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(pj.x, "base64url"), Buffer.from(pj.y, "base64url")]);
  return { publicKey: b64u(pub), privateKey: pj.d };
}

function privateKeyObject(v) {
  const pub = Buffer.from(v.publicKey, "base64url");
  return createPrivateKey({ key: { kty: "EC", crv: "P-256", d: v.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: "jwk" });
}

export function vapidJwt(audience, v, subject = "https://one-money.onrender.com", now = Date.now()) {
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const body = b64u(JSON.stringify({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const sig = createSign("SHA256").update(head + "." + body).sign({ key: privateKeyObject(v), dsaEncoding: "ieee-p1363" });
  return head + "." + body + "." + b64u(sig);
}

export function verifyJwt(jwt, publicKeyB64u) {
  const [h, b, s] = String(jwt).split(".");
  const pub = Buffer.from(publicKeyB64u, "base64url");
  const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: "jwk" });
  return createVerify("SHA256").update(h + "." + b).verify({ key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
}

// Só aceitamos endereços dos serviços de push dos navegadores (evita o servidor ser usado para chamar qualquer URL).
const ALLOWED = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.services\.mozilla\.com$/];
export function endpointAllowed(endpoint) {
  try {
    const u = new URL(endpoint);
    if (process.env.ISAAC_PUSH_ALLOW_ANY === "1") return true;
    return u.protocol === "https:" && ALLOWED.some(r => r.test(u.hostname));
  } catch { return false; }
}
export const endpointHash = endpoint => createHash("sha256").update(String(endpoint)).digest("hex").slice(0, 40);

// Retorna "ok", "gone" (assinatura morta: apagar) ou "error".
export async function sendPush(endpoint, v, fetchImpl = fetch) {
  if (!endpointAllowed(endpoint)) return "gone";
  try {
    const aud = new URL(endpoint).origin;
    const r = await fetchImpl(endpoint, {
      method: "POST",
      headers: { Authorization: "vapid t=" + vapidJwt(aud, v) + ", k=" + v.publicKey, TTL: "3600", Urgency: "high", "Content-Length": "0" },
      signal: AbortSignal.timeout(8000)
    });
    if (r.status === 404 || r.status === 410) return "gone";
    return r.ok ? "ok" : "error";
  } catch { return "error"; }
}
