// Testes das habilidades locais (contas, conversões, conversa básica). Rodar: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { solveMath, convertUnits, smallTalk, localSkill, formatNumber, timeFacts } from "../local-skills.js";

const ans = (f, q) => { const r = f(q); return r ? r.answer : null; };

test("contas com várias operações respeitam a precedência", () => {
  assert.equal(ans(solveMath, "Quanto é 7 vezes 8 mais 3?"), "59");
  assert.equal(ans(solveMath, "quanto é 3 mais 4 vezes 2"), "11");
  assert.equal(ans(solveMath, "(2+3)*4"), "20");
  assert.equal(ans(solveMath, "100 dividido por 4 menos 5"), "20");
  assert.equal(ans(solveMath, "2,5 vezes 4"), "10");
  assert.equal(ans(solveMath, "10 / 4"), "2,5");
});
test("porcentagem, raiz e potência", () => {
  assert.equal(ans(solveMath, "Quanto é 15% de 200?"), "15% de 200 é 30.");
  assert.equal(ans(solveMath, "quanto é 20 por cento de 150"), "20% de 150 é 30.");
  assert.equal(ans(solveMath, "Qual a raiz quadrada de 144?"), "A raiz quadrada de 144 é 12.");
  assert.equal(ans(solveMath, "raiz cúbica de 27"), "A raiz cúbica de 27 é 3.");
  assert.equal(ans(solveMath, "5 ao quadrado"), "5 ao quadrado é 25.");
  assert.equal(ans(solveMath, "2 elevado a 10"), "2 elevado a 10 é 1024.");
});
test("divisão por zero e perguntas que não são conta não são respondidas", () => {
  assert.equal(solveMath("10 dividido por 0"), null);
  for (const q of ["Quem foi Santos Dumont?", "O que é inflação?", "quanto custa 3 maçãs mais 2 peras", "Estamos em 2026-12-20", "oi", "Quantos dias tem uma semana?"])
    assert.equal(solveMath(q), null, q);
});
test("conversão de unidades usa a unidade pedida (milhas não viram metros)", () => {
  assert.match(ans(convertUnits, "Converta 10 km em milhas"), /^10 quilômetros equivalem a 6,2137 milhas\.$/);
  assert.match(ans(convertUnits, "2 horas em minutos"), /120 minutos/);
  assert.match(ans(convertUnits, "5 kg para libras"), /11,0231 libras/);
  assert.match(ans(convertUnits, "100 graus celsius em fahrenheit"), /212 °F/);
  assert.match(ans(convertUnits, "0 c em k"), /273,15 K/);
});
test("conversão entre grandezas diferentes avisa, e unidade desconhecida não chuta", () => {
  assert.match(ans(convertUnits, "10 km em kg"), /grandezas diferentes/);
  assert.equal(convertUnits("10 gatos em cachorros"), null);
  assert.equal(convertUnits("5 minutos para chegar"), null);
});
test("conversa básica", () => {
  assert.match(ans(smallTalk, "Obrigado!"), /De nada/);
  assert.match(ans(smallTalk, "valeu"), /De nada/);
  assert.match(ans(smallTalk, "Tchau"), /Até mais/);
  assert.equal(ans(smallTalk, "Qual é o seu nome?"), "Meu nome é Isaac.");
  assert.match(ans(smallTalk, "Quem criou você?"), /Anthony/);
  assert.match(ans(smallTalk, "quem te criou"), /Anthony/);
  assert.match(ans(smallTalk, "Quem criou o Isaac?"), /Anthony/);
  assert.match(ans(smallTalk, "O que você sabe fazer?"), /contas/);
  assert.match(smallTalk("Me conta uma piada", { seed: 1 }).answer, /zero/);
  assert.match(ans(smallTalk, "tudo bem?"), /Tudo bem/);
});
test("conversa básica não sequestra perguntas de verdade", () => {
  for (const q of ["Quem foi Albert Einstein?", "O que é fotossíntese?", "Obrigado por explicar a relatividade, agora me fale de Newton", "Quem criou o Python?", "Quem criou a lâmpada?"])
    assert.equal(smallTalk(q), null, q);
});
test("formatação pt-BR", () => {
  assert.equal(formatNumber(1234.5), "1234,5");
  assert.equal(formatNumber(12345678), "12.345.678");
  assert.equal(formatNumber(0.1 + 0.2), "0,3");
});
test("entrada única", () => {
  assert.equal(localSkill("Quanto é 2 mais 2?").kind, "conta");
  assert.equal(localSkill("x".repeat(500)), null);
  assert.equal(localSkill(""), null);
});

test("fatos básicos de tempo", () => {
  assert.equal(ans(timeFacts, "Quantos dias tem uma semana?"), "Uma semana tem 7 dias.");
  assert.equal(ans(timeFacts, "quantas horas tem um dia"), "Um dia tem 24 horas.");
  assert.equal(ans(timeFacts, "Quantos meses tem um ano?"), "Um ano tem 12 meses.");
  assert.match(ans(timeFacts, "quantos dias tem um ano"), /365 dias.*366/);
  assert.match(ans(timeFacts, "Quantos dias tem fevereiro?"), /28 dias.*29/);
  assert.equal(ans(timeFacts, "quantos dias tem março"), "Março tem 31 dias.");
  assert.equal(timeFacts("Quantos dias tem a viagem?"), null);
  assert.equal(timeFacts("quantos segundos tem uma semana"), null);
});

test("porcentagem dentro de uma conta maior não perde o resto da conta", () => {
  assert.equal(ans(solveMath, "Quanto é 1000 menos 15% de 1000?"), "850");
  assert.equal(ans(solveMath, "quanto é 200 mais 10%"), "220");
  assert.equal(ans(solveMath, "500 menos 20 por cento"), "400");
  assert.equal(ans(solveMath, "Quanto é 15% de 200?"), "15% de 200 é 30.");
  assert.equal(ans(solveMath, "2 mais 15% de 200"), "32");
});

test("conversa simples sem modelo de linguagem", () => {
  assert.match(smallTalk("Estou cansado", { llm: false }).answer, /dia foi puxado/);
  assert.match(smallTalk("estou triste hoje").answer, /Sinto muito/);
  assert.match(smallTalk("Você é um robô?").answer, /inteligência artificial/);
  assert.match(smallTalk("Vamos conversar").answer, /Vamos/);
  assert.match(smallTalk("To entediado").answer, /piada/);
});

test("com modelo de linguagem, a conversa fica com ele", () => {
  assert.equal(smallTalk("Estou cansado", { llm: true }), null);
  assert.equal(smallTalk("Você é um robô?", { llm: true }), null);
  // identidade e agradecimento continuam determinísticos
  assert.match(smallTalk("Quem criou você?", { llm: true }).answer, /Anthony/);
  assert.match(smallTalk("Obrigado", { llm: true }).answer, /De nada/);
});

test("frases maiores não são sequestradas pela conversa simples", () => {
  assert.equal(smallTalk("Estou cansado de esperar o resultado do exame de amanhã"), null);
  assert.equal(smallTalk("Estou triste porque perdi o emprego"), null);
});

test("pergunta sobre capacidade do Isaac", () => {
  assert.match(smallTalk("Isaac, você sabe cozinhar?").answer, /Posso tentar/);
  assert.equal(smallTalk("Você sabe quem foi Santos Dumont?"), null);
  assert.equal(smallTalk("Você pode me ajudar?"), null);
  assert.equal(smallTalk("Você sabe o que é inflação?"), null);
});

test("saudações por horário e divisão com vírgula", () => {
  assert.equal(smallTalk("Boa tarde").answer, "Boa tarde! Como posso ajudar?");
  assert.equal(smallTalk("Boa noite", { llm: true }).answer, "Boa noite! Como posso ajudar?");
  assert.equal(localSkill("Quanto é 100 dividido por 8?").answer, "12,5");
});

import { isConversationalReply } from "../local-skills.js";
test("respostas curtas ao Isaac são conversa, não pesquisa", () => {
  for (const t of ["Sim tenho", "não", "Com certeza", "um pouco", "Sim, sinto muito", "Talvez", "pode ser"]) assert.ok(isConversationalReply(t), t);
  for (const t of ["Sim tenho?", "quem foi Newton", "preço do dólar", "tenho um carro azul e quero vender", "pesquisa sobre sim"]) assert.ok(!isConversationalReply(t), t);
});

test("resposta curta olhando a última mensagem do Isaac", async () => {
  const { isConversationalReply, answersLastQuestion } = await import("../local-skills.js");
  const q = "1. Naruto\n2. One Punch Man\n\nCurtiu algum desses?";
  assert.equal(isConversationalReply("Simm", q), true);
  assert.equal(isConversationalReply("nãooo", ""), true);
  assert.equal(isConversationalReply("gostei do primeiro", q), true);
  assert.equal(isConversationalReply("Quem foi Santos Dumont", q), false);
  assert.equal(isConversationalReply("Pesquise sobre dólar", q), false);
  assert.equal(isConversationalReply("gostei do primeiro", "Aqui está a resposta."), false);
  assert.equal(answersLastQuestion("Cyrus", "Qual rapper você ouve?"), true);
});

test("resposta mais longa à pergunta do Isaac continua sendo conversa", async () => {
  const { isConversationalReply } = await import("../local-skills.js");
  const q = "Curtiu algum desses?";
  assert.equal(isConversationalReply("Gostei mais do segundo porque tem luta boa", q), true);
  assert.equal(isConversationalReply("Prefiro o primeiro, mas já vi todos eles", q), true);
  assert.equal(isConversationalReply("Santos Dumont inventou o avião em Paris", q), false);
  assert.equal(isConversationalReply("Pesquise sobre a história da aviação no Brasil", q), false);
});

test("frase longa com 'minha mãe… e eu quero' não vira fato aprendido", async () => {
  const { extractFact } = await import("../brain.js");
  assert.equal(extractFact("Minha mãe colocou family link no meu celular e eu quero pegar meu Minecraft de volta, como eu faço isso?"), null);
  assert.equal(extractFact("Minha mãe colocou filme de meu celular e eu quero"), null);
  assert.equal(extractFact("Meu nome é Ana")?.value, "Ana");
});
