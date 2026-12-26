import test from "node:test";
import assert from "node:assert/strict";
import { generateVapid, vapidJwt, verifyJwt, endpointAllowed, endpointHash, sendPush } from "../push.js";

test("chaves VAPID e assinatura ES256 conferem", () => {
  const v = generateVapid();
  assert.equal(Buffer.from(v.publicKey, "base64url").length, 65);
  const jwt = vapidJwt("https://fcm.googleapis.com", v);
  assert.equal(verifyJwt(jwt, v.publicKey), true);
  assert.equal(verifyJwt(jwt, generateVapid().publicKey), false);
  const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url"));
  assert.equal(claims.aud, "https://fcm.googleapis.com");
});
test("só endereços de serviços de push dos navegadores", () => {
  assert.equal(endpointAllowed("https://fcm.googleapis.com/fcm/send/abc"), true);
  assert.equal(endpointAllowed("https://updates.push.services.mozilla.com/wpush/v2/x"), true);
  assert.equal(endpointAllowed("https://web.push.apple.com/abc"), true);
  assert.equal(endpointAllowed("http://fcm.googleapis.com/x"), false);
  assert.equal(endpointAllowed("https://exemplo.com/x"), false);
  assert.equal(endpointAllowed("https://169.254.169.254/latest"), false);
  assert.equal(endpointAllowed("lixo"), false);
});
test("sendPush envia cabeçalhos VAPID e interpreta 410", async () => {
  const v = generateVapid();
  let seen;
  const ok = async (url, o) => { seen = { url, o }; return { status: 201, ok: true }; };
  assert.equal(await sendPush("https://fcm.googleapis.com/fcm/send/abc", v, ok), "ok");
  assert.match(seen.o.headers.Authorization, /^vapid t=.+, k=.+/);
  assert.equal(await sendPush("https://fcm.googleapis.com/fcm/send/abc", v, async () => ({ status: 410, ok: false })), "gone");
  assert.equal(await sendPush("https://fcm.googleapis.com/fcm/send/abc", v, async () => { throw new Error("x"); }), "error");
  assert.equal(await sendPush("https://exemplo.com/x", v, ok), "gone");
  assert.equal(endpointHash("a").length, 40);
});
