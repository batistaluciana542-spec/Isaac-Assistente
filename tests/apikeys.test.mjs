import test from "node:test";
import assert from "node:assert/strict";
import { createKey, listKeys, revokeKey, findKey, parseKey, keyRate, MAX_KEYS, LIMITS } from "../apikeys.js";

const mkdb = () => { const db = { apiKeys: [] }; Object.defineProperty(db, "__owner", { value: "abc-123_user", enumerable: false }); return db; };

test("cria chave, guarda só o hash e acha de volta", () => {
  const db = mkdb();
  const { key, record } = createKey(db, "Meu app");
  assert.match(key, /^isk_[A-Za-z0-9_-]+_[a-f0-9]{48}$/);
  assert.ok(!JSON.stringify(db).includes(key.split("_").pop()), "o segredo não pode ficar guardado");
  const p = parseKey(key);
  assert.equal(p.owner, "abc-123_user");
  assert.equal(findKey(db, p.secret).id, record.id);
  assert.equal(findKey(db, "0".repeat(48)), null);
  assert.equal(listKeys(db).length, 1);
});
test("revogar bloqueia a chave", () => {
  const db = mkdb();
  const { key, record } = createKey(db, "x");
  assert.equal(revokeKey(db, record.id), true);
  assert.equal(findKey(db, parseKey(key).secret), null);
  assert.equal(listKeys(db).length, 0);
  assert.equal(revokeKey(db, record.id), false);
});
test("limite de chaves ativas e formato inválido", () => {
  const db = mkdb();
  for (let i = 0; i < MAX_KEYS; i++) assert.ok(createKey(db, "k" + i).key);
  assert.ok(createKey(db, "extra").error);
  assert.equal(parseKey("isk_xx_curta"), null);
  assert.equal(parseKey("sk-123"), null);
});
test("limite por minuto", () => {
  const id = "rate-test";
  let last;
  for (let i = 0; i < LIMITS.perMinute + 1; i++) last = keyRate(id, 1_000_000);
  assert.equal(last.ok, false);
  assert.equal(keyRate(id, 1_000_000 + 61_000).ok, true);
});
