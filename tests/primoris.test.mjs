import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-primoris-"));
process.env.ISAAC_PRIMORIS_FILE = path.join(dir, "dados.json");
process.env.ISAAC_TZ = "America/Fortaleza";
const P = await import("../primoris-capabilities.js");
const run = async q => (await P.runPrimorisAction(q));

test("dateText e timeText usam o fuso do usuário e só aceitam hora explícita", () => {
  // 22/12/2026 02:49 em Fortaleza = 05:49 UTC; "hoje" é dia 22, "amanhã" dia 23
  const now = new Date("2026-12-22T05:49:00Z");
  assert.equal(P.dateText("amanhã", now), "2026-12-23");
  assert.equal(P.dateText("depois de amanhã", now), "2026-12-24");
  assert.equal(P.dateText("na sexta", now), "2026-12-25");
  assert.equal(P.dateText("daqui a 3 dias", now), "2026-12-25");
  // 23h30 em Fortaleza já é o dia seguinte em UTC, mas "hoje" continua sendo o dia local
  assert.equal(P.dateText("hoje", new Date("2026-12-23T02:30:00Z")), "2026-12-22");
  assert.equal(P.timeText("às 9h"), "09:00");
  assert.equal(P.timeText("às 3 da tarde"), "15:00");
  assert.equal(P.timeText("15h30"), "15:30");
  assert.equal(P.timeText("meio-dia"), "12:00");
  assert.equal(P.timeText("comprar 3 pilhas"), null);
});

test("zonedToDate converte o relógio de Fortaleza para o instante real", () => {
  assert.equal(P.zonedToDate("2026-12-23", "09:00").toISOString(), "2026-12-23T12:00:00.000Z");
});

test("lembrete com data e hora tem o título limpo e vira aviso proativo", async () => {
  const r = await run("Me lembra amanhã às 9h de pagar a conta");
  assert.equal(r.type, "reminder");
  assert.equal(r.result.title, "pagar a conta");
  assert.equal(r.result.dueTime, "09:00");
  assert.match(r.answer, /pagar a conta.* amanhã às 09:00/);
  const list = await run("Quais são meus lembretes?");
  assert.match(list.answer, /pagar a conta/);
  const del = await run("Apaga o lembrete de pagar a conta");
  assert.match(del.answer, /apagado/);
});

test("lembrete não vira gasto por causa do número da hora", async () => {
  const r = await run("me lembre de pagar o boleto às 10h");
  assert.equal(r.type, "reminder");
});

test("anotações: salvar, listar e apagar", async () => {
  assert.match((await run("Anota: comprar pilha para o controle")).answer, /Anotado/);
  assert.match((await run("anota que a senha do wifi mudou")).answer, /2 anotações/);
  const list = await run("Mostra minhas anotações");
  assert.match(list.answer, /1\. comprar pilha/);
  assert.match((await run("Apaga a anotação 1")).answer, /Apaguei/);
});

test("lista de compras: adicionar vários, ver, tirar, comprar e limpar", async () => {
  assert.match((await run("Adiciona leite e pão na lista de compras")).answer, /leite, pão/);
  assert.match((await run("preciso comprar café, açúcar e sal")).answer, /café, açúcar, sal/);
  const list = await run("Mostra minha lista de compras");
  assert.match(list.answer, /- leite/);
  assert.match(list.answer, /5 itens/);
  assert.match((await run("Tira o pão da lista")).answer, /Tirei/);
  assert.match((await run("comprei o leite")).answer, /comprado/);
  assert.match((await run("Adiciona leite na lista de compras")).answer, /Já estava|Adicionei/);
  assert.match((await run("Limpa a lista de compras")).answer, /Limpei/);
  assert.match((await run("Mostra minha lista de compras")).answer, /vazia/);
});

test("compras sem valor não viram gasto, e com valor continuam virando", async () => {
  assert.equal(await run("Compra 3 pilhas amanhã"), null);
  assert.match((await run("Comprei uma camiseta por 50 reais")).answer, /Gasto de R\$\s?50,00/);
  assert.match((await run("Gastei 30 reais no mercado")).answer, /Gasto de R\$\s?30,00/);
});
