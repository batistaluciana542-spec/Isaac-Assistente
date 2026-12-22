import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-auth-"));
process.env.ISAAC_PRIMORIS_FILE = path.join(dir, "p.json");
process.env.ISAAC_TZ = "America/Fortaleza";

let hits = 0;
const srv = http.createServer((req, res) => {
  hits++;
  const t = String(req.headers.authorization || "").replace("Bearer ", "");
  if (req.url === "/auth/v1/user" && req.headers.apikey === "anon-key-123456789012" && t.startsWith("good-")) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ id: "u-" + t, email: t + "@x.com", user_metadata: { full_name: "Fulana" } }));
  }
  res.writeHead(401); res.end("{}");
});
await new Promise(r => srv.listen(0, "127.0.0.1", r));
const port = srv.address().port;

test("sem variáveis o login fica desligado", async () => {
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_ANON_KEY;
  const { authInfo, verifyToken } = await import("../auth.js");
  assert.equal(authInfo().enabled, false);
  assert.equal(await verifyToken("good-aaaaaaaaaaaaaaaaaaaaaaaa"), null);
});

test("verifyToken aceita token válido, recusa inválido e usa cache", async () => {
  process.env.SUPABASE_URL = "http://127.0.0.1:" + port;
  process.env.SUPABASE_ANON_KEY = "anon-key-123456789012";
  const { authInfo, verifyToken, userFromRequest } = await import("../auth.js");
  assert.equal(authInfo().enabled, true);
  const tok = "good-aaaaaaaaaaaaaaaaaaaaaaaa";
  const u = await verifyToken(tok);
  assert.equal(u.id, "u-" + tok); assert.equal(u.name, "Fulana");
  const before = hits;
  await verifyToken(tok);
  assert.equal(hits, before, "segunda checagem vem do cache");
  assert.equal(await verifyToken("bad-aaaaaaaaaaaaaaaaaaaaaaaaa"), null);
  assert.equal(await verifyToken("curto"), null);
  assert.equal((await userFromRequest({ headers: { "x-isaac-user-token": tok } })).email, tok + "@x.com");
  assert.equal(await userFromRequest({ headers: {} }), null);
});

test("dados do PRIMORIS são separados por usuário", async () => {
  const { runPrimorisAction } = await import("../primoris-capabilities.js");
  const a = await runPrimorisAction("anota: comprar presente", "ana-1");
  assert.match(a.answer, /Anotado/);
  const b = await runPrimorisAction("minhas anotações", "bia-2");
  assert.match(b.answer, /não tem anotações/i);
  const a2 = await runPrimorisAction("minhas anotações", "ana-1");
  assert.match(a2.answer, /comprar presente/);
  assert.ok(fs.existsSync(path.join(dir, "p-ana-1.json")));
});

test("visitante com login ligado é barrado nas ações pessoais", async () => {
  const { runPrimorisAction } = await import("../primoris-capabilities.js");
  const r = await runPrimorisAction("anota: segredo", undefined, { requireLogin: true });
  assert.equal(r.type, "login_required");
  const nonAction = await runPrimorisAction("quem foi newton?", undefined, { requireLogin: true });
  assert.equal(nonAction, null);
});

test.after(() => srv.close());
