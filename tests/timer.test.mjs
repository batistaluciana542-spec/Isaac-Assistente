// Timer e cronômetro: entender pedidos (parte do navegador, carregada num contexto isolado) e aviso de reserva no servidor.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ctx = {}; ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL("../assets/js/timer.js", import.meta.url), "utf8"), ctx);
const { parse, parseDuration, fmtDur, clock } = ctx.IsaacTimerParse;
const p = q => JSON.parse(JSON.stringify(parse(q)));

test("entende durações", () => {
  assert.equal(parseDuration("10 minutos"), 600);
  assert.equal(parseDuration("1 hora e 30 minutos"), 5400);
  assert.equal(parseDuration("1h30"), 5400);
  assert.equal(parseDuration("meia hora"), 1800);
  assert.equal(parseDuration("1 hora e meia"), 5400);
  assert.equal(parseDuration("quarenta e cinco minutos"), 2700);
  assert.equal(parseDuration("3 minutos e 20 segundos"), 200);
  assert.equal(parseDuration("duas horas"), 7200);
  assert.equal(parseDuration("amanhã de manhã"), null);
  assert.equal(fmtDur(5400), "1 hora e 30 minutos");
  assert.equal(fmtDur(45), "45 segundos");
  assert.equal(clock(65000), "01:05");
  assert.equal(clock(3725000), "1:02:05");
});

test("pedidos de timer", () => {
  assert.deepEqual(p("timer de 10 minutos"), { type: "start", seconds: 600, label: "" });
  assert.deepEqual(p("coloca um timer de 1 hora e 30 minutos"), { type: "start", seconds: 5400, label: "" });
  assert.deepEqual(p("me avisa em 5 minutos"), { type: "start", seconds: 300, label: "" });
  assert.deepEqual(p("me lembra daqui a 10 minutos de tirar o bolo"), { type: "start", seconds: 600, label: "tirar o bolo" });
  assert.deepEqual(p("me lembra de tirar o bolo em 10 minutos"), { type: "start", seconds: 600, label: "tirar o bolo" });
  assert.deepEqual(p("timer de 5 minutos para o ovo"), { type: "start", seconds: 300, label: "ovo" });
  assert.deepEqual(p("contagem regressiva de 10 segundos"), { type: "start", seconds: 10, label: "" });
  assert.equal(p("cancelar timer").type, "cancel");
  assert.equal(p("para o alarme").type, "cancel");
  assert.equal(p("quanto falta no timer").type, "status");
});

test("pedidos de cronômetro", () => {
  assert.equal(p("iniciar cronômetro").type, "sw-start");
  assert.equal(p("para o cronômetro").type, "sw-stop");
  assert.equal(p("zerar cronômetro").type, "sw-reset");
  assert.equal(p("continuar cronômetro").type, "sw-resume");
  assert.equal(p("quanto marca o cronômetro").type, "sw-show");
});

test("não pega o que não é timer", () => {
  for (const q of ["quanto falta pro natal", "me lembra em 2 dias de pagar a conta", "me lembra amanhã às 9h de pagar a luz", "o que é um cronômetro",
    "qual a melhor marca de cronômetro?", "timer", "alarme às 7h", "10 minutos", "timer de 0 minutos", "quanto é 10 minutos em segundos", "bom dia"]) assert.equal(parse(q), null, q);
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-timer-"));
process.env.ISAAC_PRIMORIS_FILE = path.join(dir, "dados.json");
process.env.ISAAC_TZ = "America/Fortaleza";
const P = await import("../primoris-capabilities.js");

test("aviso de reserva: nunca adianta, não aparece em compromissos e pode ser cancelado", async () => {
  const now = Date.parse("2026-12-29T15:00:20Z");          // 12:00:20 em Fortaleza
  const end = now + 10 * 60 * 1000;                        // 12:10:20
  const r = await P.scheduleTimerEvent({ owner: "u1", id: "t1", endsAt: end, title: "Timer de 10 minutos acabou: bolo" }, { now });
  assert.equal(r.ok, true);
  const db = await P.getUserDb("u1");
  const ev = db.events.find(x => x.id === "timer:t1");
  assert.equal(ev.time, "12:12");                          // 12:10:20 + 1 min, arredondado para cima = 12:12 (dispara a partir de 12:11)
  assert.equal(ev.reminder, true);
  assert.ok(P.zonedToDate(ev.date, ev.time).getTime() - 60000 >= end, "não dispara antes do fim");
  const list = await P.runPrimorisAction("quais são meus compromissos", { owner: "u1" });
  assert.doesNotMatch(String(list?.answer || ""), /Timer/);
  // vence só quando chega perto: 12:11:10 já está dentro da janela de 1 min antes de 12:12
  const due = await P.checkUpcomingEvents({ owner: "u1", now: new Date(Date.parse("2026-12-29T15:11:10Z")), windowMinutes: 15, graceMinutes: 10 });
  assert.equal(due.length, 1);
  const early = await P.checkUpcomingEvents({ owner: "u1", now: new Date(end - 5000), windowMinutes: 15, graceMinutes: 10 });
  assert.equal(early.length, 0);
  assert.deepEqual(await P.cancelTimerEvent({ owner: "u1", id: "t1" }), { ok: true, removed: 1 });
  assert.equal((await P.getUserDb("u1")).events.some(x => x.id === "timer:t1"), false);
  assert.equal((await P.scheduleTimerEvent({ owner: "u1", id: "x", endsAt: now - 1000, title: "x" }, { now })).ok, false);
  assert.equal((await P.scheduleTimerEvent({ owner: "u1", id: "y", endsAt: now + 3 * 24 * 3600 * 1000, title: "y" }, { now })).ok, false);
});
