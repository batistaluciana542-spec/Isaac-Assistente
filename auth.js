// Login via Supabase Auth (GoTrue). Sem dependências: só fetch.
// Variáveis: SUPABASE_URL e SUPABASE_ANON_KEY (chave "anon"/"publishable", feita para ser pública).
import { createHash } from "node:crypto";

const cache = new Map(); // hash do token -> { user, until }
const TTL_MS = 60_000;

function base() { return String(process.env.SUPABASE_URL || "").trim().replace(/\/$/, ""); }
function anon() { return String(process.env.SUPABASE_ANON_KEY || "").trim(); }

export function authInfo() {
  const enabled = Boolean(base() && anon());
  return { enabled, url: enabled ? base() : "", anonKey: enabled ? anon() : "" };
}

export async function verifyToken(token) {
  token = String(token || "").trim();
  if (!authInfo().enabled || token.length < 20 || token.length > 4000) return null;
  const key = createHash("sha256").update(token).digest("hex");
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.user;
  try {
    const r = await fetch(base() + "/auth/v1/user", {
      headers: { apikey: anon(), Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) { cache.delete(key); return null; }
    const u = await r.json();
    if (!u || !u.id) return null;
    const user = {
      id: String(u.id).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64),
      email: String(u.email || ""),
      name: String(u.user_metadata?.full_name || u.user_metadata?.name || "").slice(0, 80)
    };
    if (!user.id) return null;
    cache.set(key, { user, until: Date.now() + TTL_MS });
    if (cache.size > 500) for (const [k, v] of cache) if (v.until < Date.now()) cache.delete(k);
    return user;
  } catch { return null; }
}

export async function userFromRequest(req) {
  const t = req?.headers?.["x-isaac-user-token"];
  return t ? verifyToken(Array.isArray(t) ? t[0] : t) : null;
}
