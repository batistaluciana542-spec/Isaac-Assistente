// Testes unitários do entendimento de perguntas e da montagem de respostas (sem rede, sem chaves).
// Rodar: npm test
import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeQuery, stripCitationMarkers, extractMainText, splitSentences,
  composeAnswer, composeAnswerDetailed, isFailureAnswer
} from "../qa.js";
import { learnFromExchange, decide } from "../brain.js";

// Textos de exemplo escritos para os testes (imitam a estrutura de uma página: menu, notas [1], rodapé).
const MOTOR_P1 = "Um motor elétrico transforma energia elétrica em energia mecânica por meio de campos magnéticos.[1] É usado em eletrodomésticos, veículos e máquinas industriais de todos os tamanhos.";
const MOTOR_P2 = "O motor é formado por eletroímãs ou imãs permanentes.[2] A parte fixa se chama estator e a parte que gira se chama rotor. Quando a bobina recebe corrente, surge um campo magnético em volta do rotor. O rotor gira porque a força magnética cria um torque sobre o eixo.";
const MOTOR_P3 = "Existem motores de corrente contínua e de corrente alternada, e cada tipo atende a aplicações diferentes na indústria, no comércio e dentro de casa.";
const MOTOR_HTML = `<html><body>
<a href="#c">Ir para o conteúdo</a><nav>Menu principal Navegação Página principal Criar conta Iniciar sessão</nav>
<h1>Motor elétrico</h1>
<p>${MOTOR_P1.replace("mecânica", "mecânica<sup>[3]</sup>")}</p><p>${MOTOR_P2}</p><p>${MOTOR_P3}</p>
<footer>Texto disponível sob licença. Política de privacidade.</footer></body></html>`;
const VENT_INTRO = "Ventilador é um aparelho que move o ar usando pás presas a um eixo que gira, aumentando a pressão do ar que passa por ele.";

test("analyzeQuery: entende o tema, os termos e o tipo da pergunta", () => {
  const q = analyzeQuery("Como um ventilador gira? É com imãs?");
  assert.equal(q.intent, "como");
  assert.deepEqual(q.focus.map(t => t.raw), ["ventilador"]);
  const raws = q.terms.map(t => t.raw);
  for (const w of ["ventilador", "gira", "imãs"]) assert.ok(raws.includes(w), "faltou o termo " + w);
  assert.ok(!raws.includes("como") && !raws.includes("com"), "palavras vazias não são termos");
  assert.ok(q.queries.includes("ventilador gira imãs"));
});

test("analyzeQuery: nomes próprios em sequência viram o tema", () => {
  const q = analyzeQuery("Quem foi Santos Dumont?");
  assert.equal(q.intent, "quem");
  assert.equal(q.focus.map(t => t.raw).join(" "), "santos dumont");
  assert.equal(q.queries[0], "santos dumont");
});

test("analyzeQuery: pergunta vazia ou só com palavras vazias não quebra", () => {
  assert.deepEqual(analyzeQuery("").terms, []);
  assert.deepEqual(analyzeQuery("como o que?").queries, []);
});

test("stripCitationMarkers: remove notas [1] e [a] sem estragar o texto", () => {
  assert.equal(stripCitationMarkers("O motor gira.[1] Depois para [12] .").includes("["), false);
  assert.equal(stripCitationMarkers("O motor gira [3] bem."), "O motor gira bem.");
  assert.equal(stripCitationMarkers("Veja a lista [a, b] no texto."), "Veja a lista [a, b] no texto.");
});

test("extractMainText: só os parágrafos do artigo, sem menu, rodapé nem notas", () => {
  const text = extractMainText(MOTOR_HTML);
  assert.ok(text.includes("eletroímãs ou imãs permanentes"));
  assert.ok(!/Ir para o conte|Criar conta|Menu principal|privacidade/i.test(text));
  assert.ok(!/\[\d+\]/.test(text));
  assert.equal(extractMainText("<html><body><p>Curto demais.</p></body></html>"), "");
});

test("splitSentences: não corta em abreviações", () => {
  assert.equal(splitSentences("O Dr. Silva chegou cedo ao laboratório. Depois ele foi embora.").length, 2);
});

test("composeAnswer: responde a pergunta do ventilador com as frases certas", () => {
  const sources = [
    { title: "Ventilador", content: VENT_INTRO },
    { title: "Motor elétrico", content: extractMainText(MOTOR_HTML) }
  ];
  const answer = composeAnswer("Como um ventilador gira? É com imãs?", sources);
  assert.ok(/imãs/.test(answer), "deve falar dos imãs");
  assert.ok(/gira/.test(answer), "deve explicar o giro");
  assert.ok(!/\[\d+\]/.test(answer) && !/Ir para o conte/i.test(answer));
  assert.ok(answer.length <= 950);
});

test("composeAnswer: avisa quando a fonte não trata do tema da pergunta", () => {
  const answer = composeAnswer("Como um ventilador gira? É com imãs?", [{ title: "Motor elétrico", content: extractMainText(MOTOR_HTML) }]);
  assert.match(answer, /Não achei uma fonte que trate especificamente de “ventilador”/);
  assert.match(answer, /Motor elétrico/);
});

test("composeAnswer: sem resposta direta nas fontes, devolve vazio (não inventa)", () => {
  const carros = [{ title: "Automóvel", content: "O automóvel é um veículo de rodas movido por um motor de combustão interna. Os primeiros modelos surgiram no final do século dezenove e se espalharam pelo mundo." }];
  assert.equal(composeAnswer("Como funciona a fotossíntese nos cactos?", carros), "");
  assert.equal(composeAnswerDetailed("", carros).text, "");
  assert.equal(composeAnswer("Como um ventilador gira?", []), "");
});

test("isFailureAnswer: reconhece respostas de falha e deixa as boas passarem", () => {
  assert.ok(isFailureAnswer("Encontrei informações sobre isso, mas não consegui montar uma resposta confiável agora."));
  assert.ok(isFailureAnswer("Ainda não tenho conhecimento local suficiente para responder isso."));
  assert.ok(isFailureAnswer("Consultei “Motor elétrico”, mas não achei nele uma resposta direta para a sua pergunta."));
  assert.ok(!isFailureAnswer("O rotor gira porque a força magnética cria um torque sobre o eixo."));
  assert.ok(!isFailureAnswer(""));
});

test("brain: uma resposta de falha nunca é memorizada", () => {
  const memory = { examples: [], stats: {} };
  learnFromExchange(memory, "Como um ventilador gira?", "Encontrei informações sobre isso, mas não consegui montar uma resposta confiável agora.", 0);
  assert.equal(memory.examples.length, 0);
  learnFromExchange(memory, "Como um ventilador gira?", "As pás presas ao eixo do motor giram e empurram o ar.", 0);
  assert.equal(memory.examples.length, 1);
});

test("brain: exemplos de falha já gravados são ignorados ao decidir", () => {
  const failure = "Encontrei informações sobre isso, mas não consegui montar uma resposta confiável agora.";
  const memory = { examples: [{ input: "Como um ventilador gira? É com imãs?", answer: failure, kind: "pergunta", score: 0, uses: 3 }], stats: {} };
  assert.equal(decide("Como um ventilador gira? É com imãs?", memory).bestExample, null);
});

test("verbos de comando e 'funciona' não viram o assunto da pergunta", () => {
  const a = analyzeQuery("Pesquise o preço do dólar hoje");
  assert.ok(!a.terms.some(t => t.norm === "pesquise"));
  assert.equal(a.focus[0].norm, "preco");
  const b = analyzeQuery("Como funciona um ventilador?");
  assert.equal(b.focus[0].norm, "ventilador");
});

import { lifeAnswer, parseLifeDates } from "../qa.js";
const CR7 = { title: "Cristiano Ronaldo", content: "Cristiano Ronaldo dos Santos Aveiro (Funchal, 5 de fevereiro de 1985) é um futebolista português que atua como atacante." };
const EIN = { title: "Albert Einstein", content: "Albert Einstein (Ulm, 14 de março de 1879 — Princeton, 18 de abril de 1955) foi um físico teórico alemão." };
test("datas de vida são lidas do parêntese da Wikipédia", () => {
  assert.equal(parseLifeDates(CR7.content).born.y, 1985);
  const e = parseLifeDates(EIN.content);
  assert.equal(e.born.m, 2); assert.equal(e.died.y, 1955);
});
test("idade, nascimento e morte são calculados, não copiados", () => {
  const hoje = new Date(2026, 11, 20);
  assert.equal(lifeAnswer("Quantos anos tem o Cristiano Ronaldo?", [CR7], hoje), "Cristiano Ronaldo tem 41 anos (nasceu em 5 de fevereiro de 1985, em Funchal).");
  assert.equal(lifeAnswer("Quantos anos tem o Cristiano Ronaldo?", [CR7], new Date(2026, 0, 10)), "Cristiano Ronaldo tem 40 anos (nasceu em 5 de fevereiro de 1985, em Funchal).");
  assert.match(lifeAnswer("Quando Albert Einstein nasceu?", [EIN]), /nasceu em 14 de março de 1879, em Ulm e morreu em 18 de abril de 1955/);
  assert.match(lifeAnswer("Quando o Albert Einstein morreu?", [EIN]), /aos 76 anos/);
  assert.match(lifeAnswer("Quantos anos tem Albert Einstein?", [EIN]), /morreu em 18 de abril de 1955, aos 76 anos/);
});
test("não responde idade com fonte de outra pessoa nem fora do assunto", () => {
  assert.equal(lifeAnswer("Quantos anos tem o Neymar?", [CR7]), "");
  assert.equal(lifeAnswer("O que é inflação?", [CR7]), "");
});

test("sanitizeWebText remove tags com atributos que contêm > e JSON", async () => {
  const { sanitizeWebText } = await import("../researcher.js");
  const html = `<span data-mw='{"parts":[{"template":{"target":{"wt":"Info/Álbum"},"i":0}}],"x":"a>b"}'>Um Amor Tão Grande Assim</span> é um álbum de 2005.`;
  const out = sanitizeWebText(html);
  assert.equal(out, "Um Amor Tão Grande Assim é um álbum de 2005.");
  assert.doesNotMatch(out, /[{}]|wt|data-mw/);
});

test("composeAnswerDetailed ignora frases com restos de JSON", () => {
  const src = [{ title: "Álbum", url: "u", content: `Lançamento 2005 {"wt":"x"},"i":0}}]}' Um Amor Tão Grande Assim é um álbum do Gerson Cardozo, lançado em 2005 pela Line Records.\n\nUm Amor Tão Grande Assim é um álbum gospel lançado em 2005 pela gravadora Line Records no Brasil.` }];
  const r = composeAnswerDetailed("O que é Um Amor Tão Grande Assim?", src);
  assert.doesNotMatch(r.text, /[{}]|"wt"/);
});

test("onde fica: capital federal e localização contam como resposta", () => {
  const src = [{ title: "Brasília", url: "u", content: "Brasília é a capital federal do Brasil e sede do governo do Distrito Federal. Localiza-se no Planalto Central, na Região Centro-Oeste do país, a cerca de mil quilômetros do litoral." }];
  assert.match(composeAnswerDetailed("Onde fica Brasília?", src).text, /Planalto Central/);
});

test("pergunta sobre atributo ausente avisa que não encontrou", () => {
  const src = [{ title: "Albert Einstein", url: "u", content: "Albert Einstein foi um físico teórico nascido em 1879. Ele é conhecido principalmente pela teoria da relatividade e pela contribuição à física moderna. Recebeu o Prêmio Nobel de Física de 1921." }];
  assert.match(composeAnswerDetailed("Albert Einstein era brasileiro?", src).text, /brasileiro/);
});

test("onde nasceu: responde o local de nascimento a partir da fonte", async () => {
  const { lifeAnswer, lifeKind } = await import("../qa.js");
  assert.equal(lifeKind("Ele nasceu onde?"), "local");
  assert.equal(lifeKind("Onde Santos Dumont nasceu?"), "local");
  const src = [{ title: "Alberto Santos-Dumont – Wikipédia", content: "Alberto Santos-Dumont (Palmira, 20 de julho de 1873 — Guarujá, 23 de julho de 1932) foi um inventor." }];
  assert.match(lifeAnswer("Onde Santos Dumont nasceu?", src), /nasceu em Palmira \(20 de julho de 1873\)/);
});
