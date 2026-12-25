import test from "node:test";
import assert from "node:assert/strict";
import { parseWordMeaning, parseWiktionary, lookupWord, formatWordAnswer } from "../dictionary.js";

test("detecta pedidos de significado", () => {
  assert.equal(parseWordMeaning("O que significa saudade?")?.word, "saudade");
  assert.equal(parseWordMeaning("o que quer dizer procrastinar")?.word, "procrastinar");
  assert.equal(parseWordMeaning("Significado de efêmero")?.word, "efêmero");
  assert.equal(parseWordMeaning("Quem foi Santos Dumont?"), null);
  assert.equal(parseWordMeaning("o que é inflação"), null);
});

const EXTRACT = `== Português ==
=== Substantivo ===
sau.da.de
1. Sentimento melancólico de falta de algo ou alguém.
2. Lembrança nostálgica e suave.
=== Etimologia ===
Do latim solitas.
== Inglês ==
=== Noun ===
Something else here in english.`;
test("extrai só as definições em português", () => {
  const d = parseWiktionary(EXTRACT);
  assert.ok(d.length >= 2);
  assert.ok(d.every(x => !/english|latim/i.test(x.text)));
});
test("lookupWord usa o Wikcionário e formata", async () => {
  const fake = async () => ({ ok: true, json: async () => ({ query: { pages: { 1: { title: "saudade", extract: EXTRACT } } } }) });
  const r = await lookupWord("saudade", fake);
  assert.equal(r.word, "saudade");
  assert.match(formatWordAnswer(r), /Sentimento melancólico/);
  const missing = async () => ({ ok: true, json: async () => ({ query: { pages: { "-1": { title: "xyzq", missing: "" } } } }) });
  assert.equal(await lookupWord("xyzq", missing), null);
  const down = async () => { throw new Error("rede"); };
  assert.equal(await lookupWord("saudade", down), null);
});
