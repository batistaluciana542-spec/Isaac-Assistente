// Chaves de API do Isaac: pessoas com conta criam chaves para usar o Isaac em outros serviços.
// Formato: isk_<id do dono em base64url>_<segredo>. Só o hash SHA-256 fica guardado; a chave inteira aparece uma única vez.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const MAX_KEYS = 5;
export const LIMITS = { perMinute: Number(process.env.ISAAC_KEY_RPM) || 20, perDay: Number(process.env.ISAAC_KEY_RPD) || 500 };

const sha = s => createHash("sha256").update(String(s)).digest("hex");
const b64u = s => Buffer.from(String(s), "utf8").toString("base64url");
const unb64u = s => { try { return Buffer.from(String(s), "base64url").toString("utf8"); } catch { return ""; } };
const ownerSafe = o => /^[a-zA-Z0-9_-]{1,64}$/.test(String(o || ""));

export function parseKey(raw) {
  const m = String(raw || "").trim().match(/^isk_([A-Za-z0-9_-]{2,100})_([a-f0-9]{48})$/);
  if (!m) return null;
  const owner = unb64u(m[1]);
  return ownerSafe(owner) ? { owner, secret: m[2] } : null;
}

export function publicKey(k) {
  return { id: k.id, name: k.name, prefix: k.prefix, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt || null, uses: k.uses || 0, revoked: !!k.revoked };
}

export function listKeys(db) {
  return (db.apiKeys || []).filter(k => !k.revoked).map(publicKey);
}

export function createKey(db, name) {
  db.apiKeys = Array.isArray(db.apiKeys) ? db.apiKeys : [];
  if (db.apiKeys.filter(k => !k.revoked).length >= MAX_KEYS) return { error: "Limite de " + MAX_KEYS + " chaves ativas. Apague uma para criar outra." };
  const owner = db.__owner;
  if (!ownerSafe(owner)) return { error: "Entre na sua conta para criar chaves." };
  const secret = randomBytes(24).toString("hex");
  const key = "isk_" + b64u(owner) + "_" + secret;
  const rec = {
    id: randomBytes(6).toString("hex"),
    name: String(name || "Minha chave").replace(/[\r\n<>]/g, " ").trim().slice(0, 40) || "Minha chave",
    hash: sha(secret),
    prefix: key.slice(0, 8) + "…" + secret.slice(-4),
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    uses: 0,
    revoked: false
  };
  db.apiKeys.push(rec);
  return { key, record: publicKey(rec) };
}

export function revokeKey(db, id) {
  const k = (db.apiKeys || []).find(x => x.id === String(id) && !x.revoked);
  if (!k) return false;
  k.revoked = true;
  k.revokedAt = new Date().toISOString();
  return true;
}

export function findKey(db, secret) {
  const h = Buffer.from(sha(secret));
  for (const k of db.apiKeys || []) {
    if (k.revoked) continue;
    const kh = Buffer.from(String(k.hash || ""));
    if (kh.length === h.length && timingSafeEqual(kh, h)) return k;
  }
  return null;
}

// Limite por chave (memória): X por minuto e Y por dia.
const buckets = new Map();
export function keyRate(keyId, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  let b = buckets.get(keyId);
  if (!b || b.day !== day) b = { day, dayCount: 0, minStart: now, minCount: 0 };
  if (now - b.minStart >= 60_000) { b.minStart = now; b.minCount = 0; }
  b.minCount++; b.dayCount++;
  buckets.set(keyId, b);
  if (buckets.size > 2000) for (const [k, v] of buckets) if (v.day !== day) buckets.delete(k);
  if (b.minCount > LIMITS.perMinute) return { ok: false, retryAfter: Math.max(1, Math.ceil((60_000 - (now - b.minStart)) / 1000)), reason: "minute" };
  if (b.dayCount > LIMITS.perDay) return { ok: false, retryAfter: 3600, reason: "day" };
  return { ok: true, remainingMinute: LIMITS.perMinute - b.minCount, remainingDay: LIMITS.perDay - b.dayCount };
}
