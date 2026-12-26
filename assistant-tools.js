// Ferramentas de assistente do Isaac: tradução, resumo de textos/links e correções ensinadas pelo usuário.
// Tudo aqui é independente do resto do servidor: as funções que precisam de rede ou de modelo
// de linguagem chegam por parâmetro (ctx), o que permite testar sem internet.
import dns from "node:dns/promises";
import net from "node:net";

const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/* ------------------------------------------------------------------ */
/* Tradução                                                            */
/* ------------------------------------------------------------------ */

const LANG_CODES = {
  ingles: "en", english: "en", espanhol: "es", spanish: "es", castelhano: "es", frances: "fr", french: "fr",
  italiano: "it", italian: "it", alemao: "de", german: "de", portugues: "pt", portuguese: "pt",
  japones: "ja", japanese: "ja", chines: "zh", chinese: "zh", russo: "ru", russian: "ru",
  coreano: "ko", korean: "ko", arabe: "ar", arabic: "ar", holandes: "nl", turco: "tr", polones: "pl", hindi: "hi"
};
const LANG_NAMES = {
  en: "inglês", es: "espanhol", fr: "francês", it: "italiano", de: "alemão", pt: "português",
  ja: "japonês", zh: "chinês", ru: "russo", ko: "coreano", ar: "árabe", nl: "holandês", tr: "turco", pl: "polonês", hi: "hindi"
};
const langCode = word => LANG_CODES[norm(word)] || null;
const WORD = "([A-Za-zÀ-ÿ]{4,12})";
const clip = t => String(t || "").trim().replace(/^["“”'‘’«»]+|["“”'‘’«»]+$/g, "").trim();

// Reconhece pedidos de tradução. Devolve {text, target, source|null} ou null.
export function parseTranslateRequest(input) {
  const q = String(input || "").trim();
  if (!q || q.length > 4000) return null;
  let m;
  // "traduz para inglês: bom dia"
  if ((m = q.match(new RegExp("^\\s*(?:por favor,?\\s*)?(?:traduzir|traduza|traduz|translate|tradu[cç][aã]o)\\s+(?:isso\\s+|esse texto\\s+|essa frase\\s+|o texto\\s+)?(?:para|pra|pro|em|to|into)\\s+(?:o\\s+|a\\s+)?" + WORD + "\\s*[:\\-,]?\\s*([\\s\\S]+)$", "i")))) {
    const target = langCode(m[1]);
    if (target && clip(m[2])) return { text: clip(m[2]), target, source: null };
  }
  // "traduz 'bom dia' para inglês"
  if ((m = q.match(new RegExp("^\\s*(?:por favor,?\\s*)?(?:traduzir|traduza|traduz|translate)\\s*[:\\-]?\\s*([\\s\\S]+?)\\s+(?:para|pra|pro|em|to|into)\\s+(?:o\\s+|a\\s+)?" + WORD + "\\s*[.!?]*$", "i")))) {
    const target = langCode(m[2]);
    if (target && clip(m[1])) return { text: clip(m[1]), target, source: null };
  }
  // "como se diz obrigado em espanhol?"
  if ((m = q.match(new RegExp("\\bcomo\\s+(?:se\\s+)?(?:diz|fala|escreve|dizer|falar)\\s+([\\s\\S]+?)\\s+(?:em|no|na)\\s+(?:o\\s+)?" + WORD + "\\s*\\??\\s*$", "i")))) {
    const target = langCode(m[2]);
    if (target && clip(m[1])) return { text: clip(m[1]), target, source: null };
  }
  // "qual a tradução de X para o francês?"
  if ((m = q.match(new RegExp("\\btradu[cç][aã]o\\s+de\\s+([\\s\\S]+?)\\s+(?:para|pra|em)\\s+(?:o\\s+|a\\s+)?" + WORD + "\\s*\\??\\s*$", "i")))) {
    const target = langCode(m[2]);
    if (target && clip(m[1])) return { text: clip(m[1]), target, source: null };
  }
  // "o que significa 'hello' em inglês?" -> do inglês para o português
  if ((m = q.match(new RegExp("\\bo\\s+que\\s+(?:significa|quer\\s+dizer)\\s+([\\s\\S]+?)\\s+(?:em|no)\\s+(?:o\\s+)?" + WORD + "\\s*\\??\\s*$", "i")))) {
    const source = langCode(m[2]);
    if (source && source !== "pt" && clip(m[1])) return { text: clip(m[1]), target: "pt", source };
  }
  return null;
}

// Palpite simples do idioma de origem quando vamos traduzir PARA o português.
const STOPWORDS = {
  en: ["the", "and", "is", "are", "you", "what", "this", "that", "with", "for", "have", "how", "where", "hello", "thank", "thanks", "good", "morning", "please", "my", "your", "i"],
  es: ["el", "la", "los", "las", "es", "que", "por", "para", "con", "una", "como", "donde", "hola", "gracias", "buenos", "dias", "yo", "tu", "muy"],
  fr: ["le", "les", "des", "est", "une", "pour", "avec", "bonjour", "merci", "vous", "je", "tu", "nous", "comment", "oui"],
  it: ["il", "gli", "che", "per", "con", "una", "ciao", "grazie", "buongiorno", "sono", "come", "dove", "molto"],
  de: ["der", "die", "das", "und", "ist", "nicht", "ich", "du", "mit", "danke", "guten", "morgen", "wie", "bitte"]
};
export function guessLanguage(text) {
  const words = norm(text).match(/[a-z]+/g) || [];
  let best = "en", bestScore = 0;
  for (const [lang, list] of Object.entries(STOPWORDS)) {
    const score = words.filter(w => list.includes(w)).length;
    if (score > bestScore) { best = lang; bestScore = score; }
  }
  return bestScore > 0 ? best : "en";
}

// Frases comuns (português -> outros idiomas) para funcionar mesmo sem internet e sem modelo.
const PHRASES = {
  "bom dia": { en: "Good morning", es: "Buenos días", fr: "Bonjour", it: "Buongiorno", de: "Guten Morgen" },
  "boa tarde": { en: "Good afternoon", es: "Buenas tardes", fr: "Bon après-midi", it: "Buon pomeriggio", de: "Guten Tag" },
  "boa noite": { en: "Good night", es: "Buenas noches", fr: "Bonne nuit", it: "Buona notte", de: "Gute Nacht" },
  "oi": { en: "Hi", es: "Hola", fr: "Salut", it: "Ciao", de: "Hallo" },
  "ola": { en: "Hello", es: "Hola", fr: "Bonjour", it: "Ciao", de: "Hallo" },
  "tchau": { en: "Bye", es: "Adiós", fr: "Au revoir", it: "Ciao", de: "Tschüss" },
  "obrigado": { en: "Thank you", es: "Gracias", fr: "Merci", it: "Grazie", de: "Danke" },
  "obrigada": { en: "Thank you", es: "Gracias", fr: "Merci", it: "Grazie", de: "Danke" },
  "por favor": { en: "Please", es: "Por favor", fr: "S'il vous plaît", it: "Per favore", de: "Bitte" },
  "de nada": { en: "You're welcome", es: "De nada", fr: "De rien", it: "Prego", de: "Gern geschehen" },
  "desculpe": { en: "Sorry", es: "Perdón", fr: "Désolé", it: "Scusa", de: "Entschuldigung" },
  "tudo bem": { en: "Everything is fine", es: "Todo bien", fr: "Tout va bien", it: "Tutto bene", de: "Alles gut" },
  "tudo bem?": { en: "How are you?", es: "¿Qué tal?", fr: "Ça va ?", it: "Tutto bene?", de: "Alles gut?" },
  "eu te amo": { en: "I love you", es: "Te quiero", fr: "Je t'aime", it: "Ti amo", de: "Ich liebe dich" },
  "sim": { en: "Yes", es: "Sí", fr: "Oui", it: "Sì", de: "Ja" },
  "nao": { en: "No", es: "No", fr: "Non", it: "No", de: "Nein" },
  "quanto custa": { en: "How much does it cost?", es: "¿Cuánto cuesta?", fr: "Combien ça coûte ?", it: "Quanto costa?", de: "Wie viel kostet das?" },
  "onde fica o banheiro": { en: "Where is the bathroom?", es: "¿Dónde está el baño?", fr: "Où sont les toilettes ?", it: "Dov'è il bagno?", de: "Wo ist die Toilette?" },
  "eu nao entendo": { en: "I don't understand", es: "No entiendo", fr: "Je ne comprends pas", it: "Non capisco", de: "Ich verstehe nicht" },
  "voce fala portugues": { en: "Do you speak Portuguese?", es: "¿Hablas portugués?", fr: "Parlez-vous portugais ?", it: "Parli portoghese?", de: "Sprichst du Portugiesisch?" },
  "como vai voce": { en: "How are you?", es: "¿Cómo estás?", fr: "Comment allez-vous ?", it: "Come stai?", de: "Wie geht es dir?" },
  "prazer em conhecer voce": { en: "Nice to meet you", es: "Mucho gusto", fr: "Enchanté", it: "Piacere di conoscerti", de: "Freut mich, dich kennenzulernen" },
  "socorro": { en: "Help!", es: "¡Ayuda!", fr: "Au secours !", it: "Aiuto!", de: "Hilfe!" },
  "agua": { en: "Water", es: "Agua", fr: "Eau", it: "Acqua", de: "Wasser" },
  "saude": { en: "Cheers", es: "Salud", fr: "Santé", it: "Salute", de: "Prost" }
};
function phrasebook(text, target) {
  const lookup = (t, question) => {
    const key = norm(t).replace(/[!.¡¿?,;]+/g, "").replace(/\s+/g, " ").trim();
    return (question && PHRASES[key + "?"]) || PHRASES[key] || null;
  };
  const whole = lookup(text, /\?\s*$/.test(text));
  if (whole && whole[target]) return whole[target];
  // Frases compostas ("bom dia, tudo bem?"): traduz cada pedaço e só aceita se todos forem conhecidos.
  const pieces = String(text).match(/[^,;.!?]+[,;.!?]*/g) || [];
  if (pieces.length < 2) return null;
  const out = [];
  for (const piece of pieces) {
    const hit = lookup(piece, /\?/.test(piece));
    if (!hit || !hit[target]) return null;
    out.push(out.length && !/^(I |I'|¿|¡)/.test(hit[target]) ? hit[target].charAt(0).toLowerCase() + hit[target].slice(1) : hit[target]);
  }
  return out.join(", ").replace(/([?!]),/g, "$1");
}

function chunkText(text, max = 450) {
  const parts = String(text).split(/(?<=[.!?])\s+/);
  const out = []; let cur = "";
  for (const p of parts) {
    if ((cur + " " + p).trim().length > max && cur) { out.push(cur.trim()); cur = p; } else cur = (cur + " " + p).trim();
  }
  if (cur) out.push(cur.trim());
  return out.flatMap(c => c.length <= max ? [c] : c.match(new RegExp(".{1," + max + "}", "g")));
}

async function myMemory(text, source, target, fetchFn) {
  const out = [];
  for (const chunk of chunkText(text)) {
    const url = "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(chunk) + "&langpair=" + encodeURIComponent(source + "|" + target);
    const r = await fetchFn(url, { signal: AbortSignal.timeout(7000) });
    if (!r.ok) throw new Error("MyMemory HTTP " + r.status);
    const j = await r.json();
    const t = String(j?.responseData?.translatedText || "").trim();
    if (Number(j?.responseStatus) !== 200 || !t || /MYMEMORY WARNING|INVALID|QUERY LENGTH LIMIT/i.test(t)) throw new Error("MyMemory sem tradução");
    out.push(t.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
  }
  return out.join(" ");
}

// Traduz. Ordem: modelo de linguagem (melhor) -> serviço MyMemory (sem chave) -> frases prontas.
export async function translateText({ text, target, source = null }, ctx = {}) {
  const body = String(text || "").trim().slice(0, 1500);
  const targetName = LANG_NAMES[target] || target;
  const src = source || (target === "pt" ? guessLanguage(body) : "pt");
  if (!body) return { ok: false, answer: "O que você quer que eu traduza?" };
  const book = src === "pt" ? phrasebook(body, target) : null;
  if (typeof ctx.ask === "function" && ctx.llmAvailable) {
    try {
      const out = await ctx.ask({
        messages: [
          { role: "system", content: `Você é um tradutor profissional. Traduza o texto do usuário para ${targetName}. Responda somente com a tradução, sem explicações e sem aspas.` },
          { role: "user", content: body }
        ], temperature: 0.1, maxTokens: 800, timeoutMs: 12000
      });
      if (out && String(out).trim()) return done(String(out).trim(), "modelo");
    } catch { /* tenta o próximo */ }
  }
  if (book) return done(book, "frases");
  // Serviço de terceiros (MyMemory) é só reserva quando o modelo não responde. ISAAC_EXTERNAL_TRANSLATE=false desliga.
  const external = ctx.externalTranslate ?? (String(process.env.ISAAC_EXTERNAL_TRANSLATE || "true").toLowerCase() !== "false");
  if (external) {
    try {
      const out = await myMemory(body, src, target, ctx.fetchFn || fetch);
      if (out) return done(out, "mymemory");
    } catch { /* cai para a mensagem de erro */ }
  }
  return { ok: false, answer: "Não consegui traduzir agora: " + (external ? "o serviço de tradução não respondeu." : "sem o modelo de linguagem próprio eu só traduzo frases curtas e comuns.") + " Frases curtas e comuns (como “bom dia” ou “obrigado”) eu traduzo mesmo offline." };
  function done(t, via) {
    return { ok: true, via, translation: t, answer: `Em ${targetName}:\n\n**${t}**` };
  }
}

/* ------------------------------------------------------------------ */
/* Resumo                                                              */
/* ------------------------------------------------------------------ */

const SUMMARY_VERBS = "(?:resum[eao]r?|resume|resuma|resumir|sintetiz[ae]r?|faz(?:er)?\\s+um\\s+resumo\\s+d[eoa]s?|fa[cç]a\\s+um\\s+resumo\\s+d[eoa]s?|do\\s+que\\s+(?:se\\s+)?trata|o\\s+que\\s+(?:diz|fala|tem)\\s+n[oae])";

// Devolve {type:"url", url} | {type:"text", text} | {type:"empty"} | null
export function parseSummarizeRequest(input) {
  const q = String(input || "").trim();
  if (!q) return null;
  const url = q.match(/https?:\/\/[^\s<>"')]+/i);
  if (url && new RegExp("\\b" + SUMMARY_VERBS, "i").test(q) && q.replace(url[0], "").trim().length < 300)
    return { type: "url", url: url[0].replace(/[.,;!?]+$/, "") };
  let m = q.match(new RegExp("^\\s*(?:por favor,?\\s*)?" + SUMMARY_VERBS + "\\s*(?:isso|esse texto|este texto|o texto|a seguir|abaixo)?\\s*[:\\-]?\\s*([\\s\\S]*)$", "i"));
  if (m) {
    const text = m[1].trim();
    if (text.length >= 150) return { type: "text", text };
    if (text.length < 20) return { type: "empty" };
    return { type: "short", text };
  }
  m = q.match(/^([\s\S]{150,}?)\s*\n+\s*(?:resum[ae]|resuma|resume)(?:\s+isso|\s+esse texto)?[.!?]*\s*$/i);
  if (m) return { type: "text", text: m[1].trim() };
  return null;
}

const PT_STOP = new Set("para como mais pela pelo pelos pelas porque quando onde isso essa esse esta este estao entre sobre ainda apenas todos todas outro outra outros outras seja pode podem tambem sendo foram foi era eram tem tinha dele dela deles delas aquele aquela depois antes durante muito muitos muita muitas desde assim ate cada mesmo mesma seus suas seu sua nosso nossa vez vezes forma partir quando qual quais quem the and with that this from have been".split(" "));
function sentencesOf(text) {
  return String(text).replace(/\r/g, "").split(/\n{2,}|\n(?=[-•*]|\d+[.)])/).flatMap(par =>
    par.replace(/\s+/g, " ").trim().split(/(?<=[.!?…])\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9"“(])/)
  ).map(s => s.trim()).filter(s => s.length >= 25 && s.length <= 450);
}

// Resumo extrativo: escolhe as frases mais representativas e mantém a ordem original.
export function summarizeExtractive(text, { maxSentences } = {}) {
  const sents = sentencesOf(text);
  if (sents.length <= 2) return sents;
  const total = String(text).length;
  const k = maxSentences || (total < 1200 ? 3 : total < 4000 ? 4 : 5);
  const tokens = s => (norm(s).match(/[a-z0-9]{4,}/g) || []).filter(w => !PT_STOP.has(w));
  const freq = new Map();
  for (const s of sents) for (const w of new Set(tokens(s))) freq.set(w, (freq.get(w) || 0) + 1);
  const scored = sents.map((s, i) => {
    const ws = tokens(s);
    if (!ws.length) return { s, i, score: 0 };
    const base = ws.reduce((a, w) => a + (freq.get(w) > 1 ? freq.get(w) : 0.3), 0) / Math.sqrt(ws.length);
    const pos = i === 0 ? 1.35 : i < 3 ? 1.1 : 1;
    return { s, i, score: base * pos };
  });
  const chosen = scored.sort((a, b) => b.score - a.score).slice(0, k).sort((a, b) => a.i - b.i);
  return chosen.map(x => x.s);
}

export async function summarizeText(text, ctx = {}) {
  const body = String(text || "").replace(/\r/g, "").trim();
  if (body.length < 150) return { ok: false, answer: "O texto está curto demais para resumir. Cole um texto maior depois de “resuma:”." };
  if (typeof ctx.ask === "function" && ctx.llmAvailable) {
    try {
      const out = await ctx.ask({
        messages: [
          { role: "system", content: "Você resume textos em português do Brasil, de forma fiel: não invente nada que não esteja no texto. Responda com 3 a 6 tópicos curtos iniciados por '- ', cada um com uma ideia principal." },
          { role: "user", content: body.slice(0, 12000) }
        ], temperature: 0.2, maxTokens: 600, timeoutMs: 14000
      });
      if (out && String(out).trim().length > 40) return { ok: true, via: "modelo", answer: "**Resumo**\n\n" + String(out).trim() };
    } catch { /* usa o resumo local */ }
  }
  const picked = summarizeExtractive(body);
  if (!picked.length) return { ok: false, answer: "Não consegui identificar frases claras para resumir esse texto." };
  const ratio = Math.max(1, Math.round(100 - (picked.join(" ").length / body.length) * 100));
  return { ok: true, via: "local", answer: "**Resumo**\n\n" + picked.map(s => "- " + s).join("\n") + (ratio > 5 ? "\n\n(Resumo com as frases principais do texto, cerca de " + ratio + "% menor.)" : "") };
}

/* ---------- leitura segura de links (evita acessar a rede interna) ---------- */

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7));
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
  }
  return true;
}
export async function assertPublicUrl(raw, lookup = dns.lookup) {
  let u;
  try { u = new URL(raw); } catch { throw new Error("Endereço inválido."); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Só consigo abrir links http e https.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) throw new Error("Esse endereço não é público.");
  if (net.isIP(host)) { if (isPrivateIp(host)) throw new Error("Esse endereço não é público."); return u; }
  const addrs = await lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error("Esse endereço não é público.");
  return u;
}
export async function fetchPublicPage(rawUrl, { fetchFn = fetch, lookup = dns.lookup, maxBytes = 1500000 } = {}) {
  let url = rawUrl;
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicUrl(url, lookup);
    const r = await fetchFn(url, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0 (compatible; IsaacResearch/2.0)", Accept: "text/html,text/plain" }, signal: AbortSignal.timeout(8000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { url = new URL(r.headers.get("location"), url).toString(); continue; }
    if (!r.ok) throw new Error("A página respondeu com erro " + r.status + ".");
    const type = r.headers.get("content-type") || "";
    if (!/text\/html|text\/plain/i.test(type)) throw new Error("Esse link não é uma página de texto (pode ser PDF ou imagem), e eu só resumo páginas de texto.");
    const html = (await r.text()).slice(0, maxBytes);
    return { url, html, plain: /text\/plain/i.test(type) };
  }
  throw new Error("O link redireciona vezes demais.");
}

export async function summarizeUrl(rawUrl, ctx = {}) {
  let page;
  try { page = await fetchPublicPage(rawUrl, { fetchFn: ctx.fetchFn || fetch, lookup: ctx.lookup || dns.lookup }); }
  catch (e) {
    const msg = String(e?.cause?.code || e?.code || "") + " " + String(e?.message || e);
    const friendly = /ENOTFOUND|EAI_AGAIN/.test(msg) ? "não encontrei esse endereço, confira se o link está certo"
      : /timeout|aborted/i.test(msg) ? "a página demorou demais para responder"
      : String(e?.message || e).replace(/\.$/, "");
    return { ok: false, answer: "Não consegui abrir o link: " + friendly + "." };
  }
  const title = (page.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").trim();
  const text = page.plain ? page.html : (ctx.extractText ? ctx.extractText(page.html) : page.html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, " ").replace(/\s+/g, " "));
  if (String(text || "").trim().length < 300) return { ok: false, answer: "Abri o link, mas não achei texto suficiente para resumir (a página pode carregar o conteúdo só no navegador)." };
  const r = await summarizeText(text, ctx);
  if (!r.ok) return r;
  const host = new URL(page.url).hostname.replace(/^www\./, "");
  return { ...r, title, url: page.url, host, answer: (title ? "**" + title.slice(0, 140) + "** (" + host + ")\n\n" : "") + r.answer };
}

/* ------------------------------------------------------------------ */
/* Correções ensinadas pelo usuário                                    */
/* ------------------------------------------------------------------ */

// "não, está errado, ele nasceu em Palmira" / "errado, o certo é X" / "o correto é X"
export function parseUserCorrection(input) {
  const q = String(input || "").trim();
  if (!q || q.length > 500) return null;
  let m = q.match(/^\s*(?:n[aã]o[,.!\s]+)?(?:isso\s+|essa resposta\s+|a resposta\s+)?(?:est[aá]|ta|tá|esta)\s+(?:errad[oa]|incorret[oa]|falsa?)\s*[,.:;!\-–]*\s*(?:(?:o\s+)?(?:certo|correto)\s+(?:é|e|seria)\s+|na verdade\s+(?:é\s+)?|é\s+|e\s+)?(.{2,})$/i)
    || q.match(/^\s*(?:n[aã]o[,.!\s]+)?(?:errad[oa]|incorret[oa])\s*[,.:;!\-–]+\s*(?:(?:o\s+)?(?:certo|correto)\s+(?:é|e|seria)\s+|na verdade\s+(?:é\s+)?|é\s+)?(.{2,})$/i)
    || q.match(/^\s*(?:n[aã]o[,.!\s]+)?(?:o\s+)?(?:certo|correto)\s+(?:é|e|seria)\s+(.{2,})$/i)
    || q.match(/^\s*(?:n[aã]o[,.!\s]+)?(?:na verdade|corre[cç][aã]o)\s*[,:\-–]\s*(?:é\s+)?(.{4,})$/i);
  if (!m) return null;
  const right = m[1].trim().replace(/^["“]|["”]$/g, "").trim();
  if (right.length < 2 || /^(?:eu|você|voce|queria|quero|preciso|pode|poderia|não|nao)\b/i.test(right) && right.length > 60) return null;
  return { right };
}

const CORR_STOP = new Set("quem foi qual quais como onde quando porque para sobre isso esse essa este esta uma uns umas dele dela voce pode podem tem tinha era sao ser estar fica".split(" "));
function keyWords(text) {
  return [...new Set((norm(text).match(/[a-z0-9]{3,}/g) || []).filter(w => !CORR_STOP.has(w)))];
}
export function makeTaughtEntry(question, wrongAnswer, right, now = new Date()) {
  return { id: "t" + now.getTime().toString(36) + Math.random().toString(36).slice(2, 6), question: String(question).slice(0, 300), key: keyWords(question), wrong: String(wrongAnswer || "").slice(0, 400), right: String(right).slice(0, 600), at: now.toISOString(), uses: 0 };
}
// Guarda (ou atualiza) a correção na memória. Devolve a entrada.
export function saveTaught(memory, entry) {
  memory.taught = Array.isArray(memory.taught) ? memory.taught : [];
  const same = memory.taught.find(t => t.key.length && t.key.length === entry.key.length && t.key.every(k => entry.key.includes(k)));
  if (same) { same.right = entry.right; same.wrong = entry.wrong; same.at = entry.at; return same; }
  memory.taught.push(entry);
  memory.taught = memory.taught.slice(-200);
  return entry;
}
// Procura uma correção que sirva para a pergunta atual (mesmas palavras-chave).
export function findTaught(memory, question) {
  const list = Array.isArray(memory?.taught) ? memory.taught : [];
  const words = keyWords(question);
  if (!words.length) return null;
  let best = null, bestScore = 0;
  for (const t of list) {
    if (!t.key?.length) continue;
    const inter = t.key.filter(k => words.includes(k)).length;
    const score = inter / Math.max(t.key.length, words.length);
    if (inter >= 1 && score >= 0.75 && score > bestScore) { best = t; bestScore = score; }
  }
  return best;
}

// ---------- Cotações (dólar, euro, libra, bitcoin) ----------
const QUOTE_ASSETS = [
  { re: /\b(dolar|dolares|usd)\b/, code: "USD", name: "dólar", unit: "R$" },
  { re: /\b(euro|euros|eur)\b/, code: "EUR", name: "euro", unit: "R$" },
  { re: /\b(libra|libras|gbp)\b/, code: "GBP", name: "libra", unit: "R$" },
  { re: /\b(bitcoin|btc)\b/, code: "BTC", name: "bitcoin", unit: "R$" },
];

export function parseQuoteRequest(input) {
  const n = norm(input).replace(/[?!.,;:]+/g, " ").replace(/\s+/g, " ").trim();
  if (!n || n.length > 120) return null;
  if (/\b(o que (e|sao)|quem|historia|origem|moeda de|significa|por que|porque)\b/.test(n)) return null;
  const asset = QUOTE_ASSETS.find(a => a.re.test(n));
  if (!asset) return null;
  // Quem pergunta "quanto vale 10 dólares em reais" é conversão, não cotação do dia: deixa para a conta.
  if (/\b\d+(?:[.,]\d+)?\s*(dolar|dolares|euro|euros|libra|libras|usd|eur|gbp|btc|bitcoin)\b/.test(n)) return null;
  const intent = /\b(cotacao|quanto (esta|ta|vale|custa|sai|estao|ta valendo|esta valendo)|a quanto (esta|ta)|valor d[oae]|preco d[oae]|como (esta|ta) (o|a)|quanto e (o|a))\b/.test(n)
    || /\b(me ve|me diz|me diga|ve ai|vê)\b.*\b(dolar|euro|libra|bitcoin)\b/.test(n)
    // "dólar comparado ao real", "dólar em relação ao real", "dólar x real", "dólar hoje"
    || /\b(comparad[oa]s?|comparacao|em relacao|x|versus|vs|contra|frente|perante)\b.*\b(real|reais)\b/.test(n)
    || /^(o |a )?(dolar|euro|libra|bitcoin)( americano| comercial)?( hoje| hj| agora| atual| atualmente)?$/.test(n);
  return intent ? asset : null;
}

function brl(v) { return "R$ " + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: v >= 1000 ? 0 : 2 }); }

export async function fetchQuote(asset, { fetchFn = fetch } = {}) {
  const getJson = async url => {
    const r = await fetchFn(url, { signal: AbortSignal.timeout(6000), headers: { accept: "application/json" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  };
  const errors = [];
  try {
    const d = await getJson(`https://economia.awesomeapi.com.br/json/last/${asset.code}-BRL`);
    const q = d[asset.code + "BRL"];
    const bid = Number(q?.bid);
    if (bid > 0) {
      const when = String(q.create_date || "").match(/(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
      return { ok: true, value: bid, when: when ? `${when[3]}/${when[2]} às ${when[4]}:${when[5]}` : "", change: Number(q.pctChange),
        source: { title: "AwesomeAPI – cotações", url: "https://docs.awesomeapi.com.br/api-de-moedas" } };
    }
  } catch (e) { errors.push(String(e?.message || e)); }
  if (asset.code !== "BTC") {
    try {
      const d = await getJson(`https://api.frankfurter.dev/v1/latest?base=${asset.code}&symbols=BRL`);
      const v = Number(d?.rates?.BRL);
      if (v > 0) {
        const m = String(d.date || "").match(/(\d{4})-(\d{2})-(\d{2})/);
        return { ok: true, value: v, when: m ? `${m[3]}/${m[2]} (cotação diária do BCE)` : "", change: NaN,
          source: { title: "Frankfurter – taxas do Banco Central Europeu", url: "https://frankfurter.dev" } };
      }
    } catch (e) { errors.push(String(e?.message || e)); }
  }
  return { ok: false, errors };
}

export async function answerQuote(asset, ctx = {}) {
  const r = await fetchQuote(asset, ctx);
  if (!r.ok) return { ok: false, answer: `Não consegui buscar a cotação do ${asset.name} agora. Tente de novo em instantes ou confira no Banco Central ou no Google Finanças.`, sources: [] };
  const sign = Number.isFinite(r.change) && r.change !== 0 ? ` (${r.change > 0 ? "+" : ""}${r.change.toFixed(2).replace(".", ",")}% no dia)` : "";
  const art = asset.code === "BTC" ? "O" : "O";
  return { ok: true, answer: `${art} ${asset.name} está em **${brl(r.value)}**${sign}${r.when ? ` — atualizado em ${r.when}` : ""}.\nFonte: ${r.source.title}. Valores de câmbio variam ao longo do dia e podem diferir do que o seu banco cobra.`, sources: [r.source] };
}

// ---------- Conversão de moedas ("quanto seria 5 reais em dólar?") ----------
const CONV_CUR = [
  { re: "reais|real|brl", code: "BRL", sym: "R$" },
  { re: "dolares|dolar|usd", code: "USD", sym: "US$" },
  { re: "euros|euro|eur", code: "EUR", sym: "€" },
  { re: "libras|libra|gbp", code: "GBP", sym: "£" },
  { re: "bitcoins|bitcoin|btc", code: "BTC", sym: "BTC" },
];
const curOf = w => CONV_CUR.find(c => new RegExp("^(?:" + c.re + ")$").test(w));
export function parseAmount(str) {
  let t = String(str).trim();
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(",", ".");
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
}
export function parseConversionRequest(input) {
  let n = norm(input).replace(/\s+/g, " ");
  if (!n || n.length > 120) return null;
  n = n.replace(/r\$\s*(\d[\d.,]*)/g, "$1 reais").replace(/(?:us\$|\$)\s*(\d[\d.,]*)/g, "$1 dolares").replace(/€\s*(\d[\d.,]*)/g, "$1 euros").replace(/£\s*(\d[\d.,]*)/g, "$1 libras");
  n = n.replace(/[?!;]+/g, " ").replace(/[.,]+(?=\s|$)/g, "").replace(/\s+/g, " ").trim();
  const all = CONV_CUR.map(c => c.re).join("|");
  const m = n.match(new RegExp("(\\d+(?:[.,]\\d+)*)\\s*(" + all + ")\\s+(?:em|para|pra|vira|viram|dao|da|sao|equivale a|equivalem a)\\s+(?:o |a |os |as )?(" + all + ")\\b"));
  if (!m) return null;
  const from = curOf(m[2]), to = curOf(m[3]), amount = parseAmount(m[1]);
  if (!from || !to || from.code === to.code || !(amount >= 0)) return null;
  return { amount, from, to };
}
function fmtMoney(v, cur) {
  if (cur.code === "BTC") return Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 8 }) + " BTC";
  return cur.sym + " " + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export async function answerConversion(conv, ctx = {}) {
  const rate = async cur => {
    if (cur.code === "BRL") return { ok: true, value: 1 };
    const asset = QUOTE_ASSETS.find(a => a.code === cur.code);
    return fetchQuote(asset, ctx);
  };
  const [a, b] = await Promise.all([rate(conv.from), rate(conv.to)]);
  if (!a.ok || !b.ok) return { ok: false, answer: "Não consegui buscar a cotação agora para fazer essa conversão. Tente de novo em instantes.", sources: [] };
  const result = conv.amount * a.value / b.value;
  const src = [a, b].find(x => x.source)?.source;
  const rateTxt = [[conv.from, a], [conv.to, b]].filter(([c]) => c.code !== "BRL").map(([c, r]) => `1 ${c.code} = ${fmtMoney(r.value, CONV_CUR[0])}`).join(" e ");
  return { ok: true, answer: `${fmtMoney(conv.amount, conv.from)} equivalem a **${fmtMoney(result, conv.to)}**.\nCotação usada: ${rateTxt}${src ? ` (${src.title})` : ""}. O valor muda ao longo do dia e pode diferir do que o seu banco cobra.`, sources: src ? [src] : [] };
}

// "Qual o valor dele?", "e o euro?" logo depois de uma cotação: reaproveita a moeda da última resposta.
export function followUpQuote(input, lastAssistantText, lastUserText = "") {
  const n = norm(input).replace(/[?!.,;:]+/g, " ").replace(/\s+/g, " ").trim();
  const last = String(lastAssistantText || "");
  if (!/^(O|A) (dólar|euro|libra|bitcoin) está em \*\*R\$/.test(last)) {
    // A resposta anterior não foi uma cotação (ex.: veio um texto de enciclopédia), mas a pessoa vinha falando de uma moeda:
    // "Quanto tá?" depois de "Dólar comparado ao real" é pedido de cotação.
    const bare = /^(e )?(qual (e )?)?(o )?(valor|preco|cotacao)( dele| dela| disso| agora| hoje)?$|^(e )?quanto (esta|ta|vale)( agora| hoje| ele| ela)?$/.test(n);
    const prev = norm(lastUserText).replace(/[?!.,;:]+/g, " ");
    return bare ? (QUOTE_ASSETS.find(a => a.re.test(prev)) || null) : null;
  }
  const named = QUOTE_ASSETS.find(a => a.re.test(n));
  if (named && /^(e|e quanto|e como|e a|e o)\b/.test(n) && n.length < 40) return named;
  if (/^(e )?(qual (e )?)?(o )?(valor|preco|cotacao)( dele| dela| disso| agora| hoje)?$|^(e )?quanto (esta|ta|vale)( agora| hoje)?$/.test(n)) {
    const m = last.match(/^(?:O|A) (dólar|euro|libra|bitcoin)/);
    return QUOTE_ASSETS.find(a => a.name === m[1]) || null;
  }
  return null;
}

// ---------- Resposta própria a partir das fontes (sem modelo de linguagem) ----------
const STOP = new Set("para como qual quais quem onde quando porque porquê pois isso essa esse esta este tudo mais muito muita tão sobre entre ainda também fazer feito dele dela deles delas pelo pela você voce nossa nosso minha meu seus suas uma uns umas que the".split(" "));
function keywords(q) {
  return [...new Set(norm(q).replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w.length > 3 && !STOP.has(w)))];
}
function answerSentences(text) {
  return String(text || "").replace(/\s+/g, " ").match(/[^.!?]+[.!?]+(?=\s|$)/g)?.map(s => s.trim()).filter(s => s.length >= 40 && s.length <= 400) || [];
}
export function extractiveAnswer(question, sources, { maxSentences = 3, plain = false } = {}) {
  const kws = keywords(question);
  if (!kws.length) return null;
  let best = null;
  for (const src of (sources || []).slice(0, 6)) {
    const sents = answerSentences(src.content || src.snippet || "");
    const scored = sents.map((s, i) => {
      const n = norm(s);
      const hit = kws.filter(k => n.includes(k.slice(0, Math.max(4, k.length - 2)))).length;
      return { s, i, hit };
    }).filter(x => x.hit >= Math.min(2, kws.length));
    if (!scored.length) continue;
    const total = scored.reduce((a, x) => a + x.hit, 0);
    if (!best || total > best.total) best = { src, scored, total };
  }
  if (!best) return null;
  const picked = best.scored.sort((a, b) => b.hit - a.hit || a.i - b.i).slice(0, maxSentences).sort((a, b) => a.i - b.i).map(x => x.s);
  const title = String(best.src.title || "uma fonte").replace(/\s+/g, " ").trim().slice(0, 80);
  if (plain) return picked.join(" ");
  return `Não consegui montar uma explicação completa agora, mas encontrei isto em “${title}”:\n\n${picked.join(" ")}`;
}

// O Isaac termina respostas com "Quer saber mais sobre turismo, economia ou cultura?". Se a pessoa responde só
// "Economia", ela quer a economia DAQUELE assunto, não uma pesquisa genérica sobre economia.
export function resolveOptionPick(current, messages, subjectFn, isReply = () => false) {
  const words = norm(current).replace(/[!.?,;:]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 3 || /\?/.test(current) || isReply(current)) return null;
  const list = Array.isArray(messages) ? messages : [];
  const lastA = [...list].reverse().find(m => m?.role === "assistant" && String(m.content || "").trim());
  if (!lastA) return null;
  const tail = String(lastA.content).trim().split(/\n+/).filter(Boolean).pop() || "";
  if (!/\?\s*$/.test(tail)) return null;
  const tailN = " " + norm(tail).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ") + " ";
  if (!tailN.includes(" " + words.join(" ") + " ")) return null;
  const cur = String(current).trim();
  const prevUser = [...list].reverse().find(m => m?.role === "user" && String(m.content || "").trim() && String(m.content).trim() !== cur);
  const subj = prevUser ? subjectFn(String(prevUser.content)) : "";
  if (!subj) return null;
  const resolved = cur.replace(/[!.]+$/, "") + " de " + subj;
  return { question: resolved.charAt(0).toUpperCase() + resolved.slice(1), used: true, source: String(prevUser.content) };
}
