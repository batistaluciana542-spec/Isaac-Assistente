import test from "node:test";
import assert from "node:assert/strict";
import { reviewDraft, parseReview } from "../draft-review.js";

const src = [{ title: "Dólar", content: "O dólar sobe com a busca por segurança." }];
const base = { question: "por que o dólar sobe?", draft: "O dólar sobe com a busca por segurança.", sources: src };

test("parseReview entende JSON limpo, com cercas de código e lixo", () => {
  assert.deepEqual(parseReview('{"veredito":"ok"}'), { verdict: "ok" });
  assert.equal(parseReview('```json\n{"veredito":"corrigir","resposta":"Certo."}\n```').answer, "Certo.");
  assert.equal(parseReview("não sei"), null);
  assert.equal(parseReview('{"veredito":"corrigir"}'), null);
});

test("revisor aprova: vale o rascunho do Isaac", async () => {
  const r = await reviewDraft({ ...base, ask: async () => '{"veredito":"ok"}' });
  assert.equal(r.verdict, "aprovado"); assert.equal(r.answer, base.draft);
});

test("revisor corrige: vale a resposta corrigida", async () => {
  const r = await reviewDraft({ ...base, ask: async () => '{"veredito":"corrigir","resposta":"O dólar sobe quando investidores buscam segurança em crises."}' });
  assert.equal(r.verdict, "corrigido"); assert.match(r.answer, /investidores/);
});

test("revisor demora mais que o prazo: o Isaac responde logo com o rascunho", async () => {
  const t0 = Date.now();
  const r = await reviewDraft({ ...base, timeoutMs: 150, ask: () => new Promise(res => setTimeout(() => res('{"veredito":"corrigir","resposta":"Resposta tardia que não deve valer."}'), 2000)) });
  assert.equal(r.verdict, "demorou"); assert.equal(r.answer, base.draft);
  assert.ok(Date.now() - t0 < 1000);
});

test("revisor falha ou devolve lixo: rascunho do Isaac", async () => {
  for (const ask of [async () => { throw new Error("rede"); }, async () => null, async () => "blá blá"]) {
    const r = await reviewDraft({ ...base, ask });
    assert.equal(r.answer, base.draft); assert.equal(r.verdict, "indisponivel");
  }
});

test("correção que é só um pedido de desculpas é ignorada", async () => {
  const r = await reviewDraft({ ...base, ask: async () => '{"veredito":"corrigir","resposta":"Não consegui confirmar essa informação nas fontes."}' });
  assert.equal(r.answer, base.draft);
});

test("com onReject, o texto do Groq nunca vira a resposta: o Isaac refaz", async () => {
  const base2 = { question: "Quem foi X?", draft: "Rascunho do Isaac sobre X com bastante texto.", sources: [] };
  const ask = async () => '{"veredito":"corrigir","resposta":"Texto do Groq que não deve ser usado nunca."}';
  const a = await reviewDraft({ ...base2, ask, onReject: async () => "Resposta refeita pelo Isaac a partir de outra fonte." });
  assert.equal(a.verdict, "corrigido_pelo_isaac");
  assert.match(a.answer, /refeita pelo Isaac/);
  const b = await reviewDraft({ ...base2, ask, onReject: async () => "" });
  assert.equal(b.verdict, "reprovado_sem_alternativa");
  assert.equal(b.answer, base2.draft);
});
