import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTranslateRequest, translateText, guessLanguage, parseSummarizeRequest, summarizeText, summarizeExtractive,
  assertPublicUrl, summarizeUrl, parseUserCorrection, makeTaughtEntry, saveTaught, findTaught
} from "../assistant-tools.js";

test("reconhece pedidos de tradução em várias formas", () => {
  assert.deepEqual(parseTranslateRequest("Traduz para inglês: bom dia, tudo bem?"), { text: "bom dia, tudo bem?", target: "en", source: null });
  assert.deepEqual(parseTranslateRequest('Traduza "obrigado" para o espanhol'), { text: "obrigado", target: "es", source: null });
  assert.equal(parseTranslateRequest("Como se diz obrigado em francês?").target, "fr");
  assert.equal(parseTranslateRequest("Qual a tradução de casa para alemão?").target, "de");
  const r = parseTranslateRequest("O que significa hello em inglês?");
  assert.deepEqual([r.text, r.target, r.source], ["hello", "pt", "en"]);
});

test("não confunde conversa comum com tradução", () => {
  assert.equal(parseTranslateRequest("Quem foi Isaac Newton?"), null);
  assert.equal(parseTranslateRequest("Estou aprendendo inglês"), null);
  assert.equal(parseTranslateRequest("Traduz para klingon: oi"), null);
});

test("guessLanguage identifica idiomas comuns", () => {
  assert.equal(guessLanguage("Hello, how are you? Thank you"), "en");
  assert.equal(guessLanguage("Hola, muchas gracias por todo"), "es");
  assert.equal(guessLanguage("Bonjour, merci beaucoup"), "fr");
});

test("tradução offline de frases comuns, sem rede e sem modelo", async () => {
  const fail = async () => { throw new Error("sem rede"); };
  const r = await translateText({ text: "bom dia", target: "en" }, { fetchFn: fail });
  assert.equal(r.ok, true);
  assert.match(r.answer, /Good morning/);
  const e = await translateText({ text: "uma frase longa que não está no dicionário", target: "en" }, { fetchFn: fail });
  assert.equal(e.ok, false);
  assert.match(e.answer, /Não consegui traduzir/);
});

test("tradução usa o serviço MyMemory com langpair certo", async () => {
  let seen = "";
  const fetchFn = async (url) => { seen = decodeURIComponent(String(url)); return { ok: true, json: async () => ({ responseStatus: 200, responseData: { translatedText: "I need to buy bread." } }) }; };
  const r = await translateText({ text: "Eu preciso comprar pão.", target: "en" }, { fetchFn });
  assert.equal(r.via, "mymemory");
  assert.match(seen, /langpair=pt\|en/);
  assert.match(r.answer, /I need to buy bread/);
});

test("tradução rejeita aviso de cota do serviço", async () => {
  const fetchFn = async () => ({ ok: true, json: async () => ({ responseStatus: 200, responseData: { translatedText: "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY" } }) });
  const r = await translateText({ text: "Eu preciso comprar pão hoje", target: "en" }, { fetchFn });
  assert.equal(r.ok, false);
});

test("tradução prefere o modelo de linguagem quando existe", async () => {
  const ask = async ({ messages }) => { assert.match(messages[0].content, /italiano/); return "Buongiorno a tutti"; };
  const r = await translateText({ text: "Bom dia a todos", target: "it" }, { ask, llmAvailable: true, fetchFn: async () => { throw new Error("não deveria chamar"); } });
  assert.equal(r.via, "modelo");
});

const TEXTO = "A fotossíntese é o processo pelo qual plantas, algas e algumas bactérias usam a luz do sol para produzir energia. Ela ocorre principalmente nos cloroplastos, que contêm clorofila. A clorofila absorve a luz e inicia a conversão de água e dióxido de carbono em glicose. Como resultado, a fotossíntese libera oxigênio na atmosfera. O oxigênio liberado é essencial para a respiração dos seres vivos. Além disso, a glicose produzida alimenta toda a cadeia alimentar. Sem a fotossíntese, a vida na Terra como conhecemos não seria possível.";

test("reconhece pedidos de resumo de texto e de link", () => {
  assert.equal(parseSummarizeRequest("Resuma: " + TEXTO).type, "text");
  assert.equal(parseSummarizeRequest(TEXTO + "\n\nresuma isso").type, "text");
  assert.deepEqual(parseSummarizeRequest("Resume esse artigo https://exemplo.com/noticia."), { type: "url", url: "https://exemplo.com/noticia" });
  assert.equal(parseSummarizeRequest("resuma").type, "empty");
  assert.equal(parseSummarizeRequest("Quem foi Newton?"), null);
});

test("resumo extrativo escolhe frases do próprio texto e mantém a ordem", () => {
  const picked = summarizeExtractive(TEXTO);
  assert.ok(picked.length >= 3 && picked.length <= 4);
  for (const s of picked) assert.ok(TEXTO.includes(s));
  const positions = picked.map(s => TEXTO.indexOf(s));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
});

test("resumo de texto devolve tópicos e avisa quando é curto", async () => {
  const r = await summarizeText(TEXTO);
  assert.equal(r.ok, true);
  assert.match(r.answer, /^\*\*Resumo\*\*\n\n- /);
  assert.equal((await summarizeText("curto demais")).ok, false);
});

test("bloqueia links para a rede interna", async () => {
  const lookup = async (h) => [{ address: h === "intranet.exemplo.com" ? "10.0.0.5" : "93.184.216.34" }];
  await assert.rejects(() => assertPublicUrl("http://localhost:3000/api/export", lookup));
  await assert.rejects(() => assertPublicUrl("http://127.0.0.1/", lookup));
  await assert.rejects(() => assertPublicUrl("http://169.254.169.254/latest/meta-data", lookup));
  await assert.rejects(() => assertPublicUrl("http://[::1]/", lookup));
  await assert.rejects(() => assertPublicUrl("http://intranet.exemplo.com/", lookup));
  await assert.rejects(() => assertPublicUrl("file:///etc/passwd", lookup));
  await assert.doesNotReject(() => assertPublicUrl("https://exemplo.com/pagina", lookup));
});

test("resumo de link: lê a página, resume e devolve o título", async () => {
  const html = "<html><head><title>Fotossíntese &amp; vida</title></head><body><p>" + TEXTO + "</p></body></html>";
  const fetchFn = async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "text/html; charset=utf-8" }), text: async () => html });
  const lookup = async () => [{ address: "93.184.216.34" }];
  const r = await summarizeUrl("https://exemplo.com/foto", { fetchFn, lookup });
  assert.equal(r.ok, true);
  assert.match(r.answer, /Fotossíntese & vida/);
  assert.match(r.answer, /exemplo\.com/);
  const bad = await summarizeUrl("http://localhost/x", { fetchFn, lookup });
  assert.equal(bad.ok, false);
});

test("resumo de link segue redirecionamentos mas revalida cada destino", async () => {
  let n = 0;
  const fetchFn = async () => { n++; return { ok: false, status: 302, headers: new Headers({ location: "http://10.0.0.1/segredo" }), text: async () => "" }; };
  const lookup = async () => [{ address: "93.184.216.34" }];
  const r = await summarizeUrl("https://exemplo.com/redireciona", { fetchFn, lookup });
  assert.equal(r.ok, false);
  assert.equal(n, 1);
});

test("reconhece correções do usuário", () => {
  assert.equal(parseUserCorrection("Não, está errado, ele nasceu em Palmira").right, "ele nasceu em Palmira");
  assert.equal(parseUserCorrection("Errado. O certo é 1873").right, "1873");
  assert.equal(parseUserCorrection("o correto é Brasília").right, "Brasília");
  assert.equal(parseUserCorrection("Na verdade, é Canberra").right, "Canberra");
  assert.equal(parseUserCorrection("Quem foi Santos Dumont?"), null);
  assert.equal(parseUserCorrection("Está certo, obrigado"), null);
});

test("correção ensinada é guardada e reaplicada só à mesma pergunta", () => {
  const mem = {};
  saveTaught(mem, makeTaughtEntry("Qual é a capital da Austrália?", "Sydney.", "Canberra"));
  assert.equal(findTaught(mem, "qual a capital da Austrália").right, "Canberra");
  assert.equal(findTaught(mem, "Qual é a capital do Brasil?"), null);
  assert.equal(findTaught(mem, "Quem foi Newton?"), null);
  saveTaught(mem, makeTaughtEntry("Qual é a capital da Austrália?", "Canberra", "Canberra, desde 1913"));
  assert.equal(mem.taught.length, 1);
  assert.equal(findTaught(mem, "capital Austrália").right, "Canberra, desde 1913");
});

import { parseQuoteRequest, answerQuote } from "../assistant-tools.js";
import { smallTalk } from "../local-skills.js";

test("cotação: reconhece pedidos de dólar/euro/bitcoin e ignora definições e conversões", () => {
  assert.equal(parseQuoteRequest("Me vê quanto tá o dólar hj")?.code, "USD");
  assert.equal(parseQuoteRequest("cotação do euro")?.code, "EUR");
  assert.equal(parseQuoteRequest("O que é o dólar?"), null);
  assert.equal(parseQuoteRequest("Quanto é 10 dólares em reais"), null);
});

test("cotação: usa a API, cai para a segunda fonte e avisa quando tudo falha", async () => {
  const usd = { code: "USD", name: "dólar" };
  const ok = async () => ({ ok: true, json: async () => ({ USDBRL: { bid: "5.4321", create_date: "2026-12-22 14:20:11", pctChange: "-0.35" } }) });
  const a = await answerQuote(usd, { fetchFn: ok });
  assert.match(a.answer, /R\$ 5,43/); assert.equal(a.sources.length, 1);
  const fr = async u => u.includes("awesome") ? { ok: false, status: 429 } : { ok: true, json: async () => ({ date: "2026-12-22", rates: { BRL: 5.5 } }) };
  assert.match((await answerQuote(usd, { fetchFn: fr })).answer, /R\$ 5,50/);
  const bad = async () => { throw new Error("net"); };
  assert.match((await answerQuote(usd, { fetchFn: bad })).answer, /Não consegui buscar/);
});

test("saudação informal: 'Opa Isaac bão?' responde sem pesquisar", () => {
  assert.match(smallTalk("Opa Isaac bão?").answer, /Tudo bão/);
  assert.equal(smallTalk("Opa Isaac bão?").kind, "conversa");
});

import { followUpQuote } from "../assistant-tools.js";
test("cotação: 'qual o valor dele' e 'e o euro?' seguem a última cotação", () => {
  const last = "O dólar está em **R$ 5,43** (-0,35% no dia) — atualizado em 22/12 às 14:20.";
  assert.equal(followUpQuote("Qual o valor dele", last)?.code, "USD");
  assert.equal(followUpQuote("e o euro?", last)?.code, "EUR");
  assert.equal(followUpQuote("Qual o valor dele", "Olá!"), null);
});

test("saudações respondem localmente mesmo com modelo de linguagem (Pro não pesquisa 'Oii')", () => {
  for (const t of ["Oii", "oi", "Oiii!", "Olá", "Opaa", "bom dia", "Eai"]) {
    const r = smallTalk(t, { llm: true });
    assert.ok(r && r.kind === "conversa", t);
  }
});

import { extractiveAnswer } from "../assistant-tools.js";
test("sem modelo, o Isaac monta resposta própria com frases das fontes", () => {
  const src = [
    { title: "Dólar", content: "O dólar americano é a moeda oficial dos Estados Unidos. O preço do dólar sobe quando investidores buscam segurança em momentos de crise internacional. Outra frase qualquer sobre um assunto diferente e longa o bastante para passar." },
    { title: "Outro", content: "Texto sem relação nenhuma com a pergunta feita pelo usuário neste teste automatizado do Isaac." }
  ];
  const r = extractiveAnswer("por que o dólar sobe tanto?", src);
  assert.match(r, /“Dólar”/); assert.match(r, /investidores/);
  assert.equal(extractiveAnswer("receita de bolo de cenoura", src), null);
});

import { resolveOptionPick } from "../assistant-tools.js";
test("responder só 'Economia' a uma oferta do Isaac pesquisa a economia do assunto anterior", () => {
  const msgs = [
    { role: "user", content: "Me fala sobre minas gerais" },
    { role: "assistant", content: "Minas Gerais é um estado.\n\nQuer saber algo mais específico, como turismo, economia ou cultura?" },
  ];
  const subj = () => "minas gerais";
  assert.equal(resolveOptionPick("Economia", msgs, subj).question, "Economia de minas gerais");
  assert.equal(resolveOptionPick("Cultura!", msgs, subj).question, "Cultura de minas gerais");
  assert.equal(resolveOptionPick("Futebol", msgs, subj), null);
  assert.equal(resolveOptionPick("economia do Brasil hoje", msgs, subj), null);
  assert.equal(resolveOptionPick("Economia?", msgs, subj), null);
});

test("cotação: 'Dólar comparado ao real' e 'Quanto tá?' depois dele", async () => {
  const { parseQuoteRequest, followUpQuote } = await import("../assistant-tools.js");
  for (const q of ["Dólar comparado ao real", "dólar em relação ao real", "dólar x real", "Dólar hoje", "dólar"]) {
    assert.equal(parseQuoteRequest(q)?.code, "USD", q);
  }
  assert.equal(parseQuoteRequest("O que é o dólar?"), null);
  const enc = "Dólar comercial é a cotação oficial do Dólar americano em relação ao Real.";
  assert.equal(followUpQuote("Quanto tá?", enc, "Dólar comparado ao real")?.code, "USD");
  assert.equal(followUpQuote("Quanto tá?", enc, "Bom dia"), null);
});
import { parseConversionRequest, answerConversion } from "../assistant-tools.js";
test("conversão de moedas: entende o pedido e calcula com a cotação", async () => {
  const c = parseConversionRequest("Quanto seria 5 reais em dólar?");
  assert.deepEqual([c.amount, c.from.code, c.to.code], [5, "BRL", "USD"]);
  assert.equal(parseConversionRequest("converte 1.500,50 reais para euro").amount, 1500.5);
  assert.equal(parseConversionRequest("R$ 200 em dólar").from.code, "BRL");
  assert.equal(parseConversionRequest("Quanto está o dólar hoje?"), null);
  assert.equal(parseConversionRequest("quanto é 5 vezes 4"), null);
  const f = async () => ({ ok: true, json: async () => ({ USDBRL: { bid: "5.00", create_date: "2026-12-26 10:00:00", pctChange: "0" } }) });
  const r = await answerConversion(parseConversionRequest("50 reais em dólar"), { fetchFn: f });
  assert.match(r.answer, /US\$ 10,00/);
  const bad = await answerConversion(parseConversionRequest("50 reais em dólar"), { fetchFn: async () => { throw new Error("x"); } });
  assert.equal(bad.ok, false);
});
