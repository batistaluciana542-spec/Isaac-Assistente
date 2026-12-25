// Dicionário do Isaac: significado de palavras pelo Wikcionário em português (sem chave, só leitura).
const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// "o que significa X", "o que quer dizer X", "significado de X", "X significa o quê"
export function parseWordMeaning(text) {
  const raw = String(text || "").trim().replace(/[?!.]+$/g, "");
  if (!raw || raw.length > 80) return null;
  const n = norm(raw).replace(/\s+/g, " ");
  let m = n.match(/^(?:me )?(?:diz|diga|fala|fale|explica|explique )?\s*(?:o que|oque|qual)\s+(?:e |eh )?(?:significa|quer dizer|o significado d[aeo]s?|significado d[aeo]s?)\s+(?:a palavra |o termo |a giria |a expressao )?["“']?([\p{L}-]+(?: [\p{L}-]+)?)["”']?$/u)
    || n.match(/^(?:significado|definicao|sinonimo|sinonimos) d[aeo]s?\s+(?:palavra |termo |giria )?["“']?([\p{L}-]+(?: [\p{L}-]+)?)["”']?$/u)
    || n.match(/^["“']?([\p{L}-]+)["”']? (?:significa|quer dizer) (?:o que|oque|o que\b)$/u)
    || n.match(/^(?:o que|oque) significa\s+(?:a palavra |o termo )?["“']?([\p{L}-]+(?: [\p{L}-]+)?)["”']?$/u);
  if (!m) return null;
  const wn = m[1].trim();
  const at = n.lastIndexOf(wn);
  const word = (at >= 0 && norm(raw).length === raw.length ? raw.slice(at, at + wn.length) : wn).toLowerCase();
  return word.length >= 2 ? { word } : null;
}

const SKIP = /^(etimologia|pronuncia|pronúncia|traducao|tradução|sinonimos|sinônimos|antonimos|antônimos|ver tambem|ver também|anagramas|declinacao|declinação|conjugacao|conjugação|vocabulos|vocábulos|expressoes|expressões|derivacao|derivação|referencias|referências|nota|notas|hiperonimos|hipônimos|ligacoes|ligações|apesar)/i;
export function parseWiktionary(extract) {
  const lines = String(extract || "").split(/\r?\n/).map(l => l.trim());
  let inPt = false, inDef = false, cls = "";
  const defs = [];
  for (const l of lines) {
    const h = l.match(/^=+\s*(.+?)\s*=+$/);
    if (h) {
      const name = h[1];
      if (/^portugu[eê]s$/i.test(name)) { inPt = true; continue; }
      if (inPt && /^(?:[A-ZÀ-Ú][\p{L}]+)$/u.test(name) && !/^(substantivo|verbo|adjetivo|adv[eé]rbio|interjei[cç][aã]o|pronome|preposi[cç][aã]o|conjun[cç][aã]o|numeral|artigo|locu[cç][aã]o|express[aã]o|etimologia|pron[uú]ncia|tradu[cç][oõ]es|sin[oô]nimos|ant[oô]nimos)/i.test(name)) { inPt = false; continue; }
      if (inPt && /^(substantivo|verbo|adjetivo|adv[eé]rbio|interjei[cç][aã]o|pronome|preposi[cç][aã]o|conjun[cç][aã]o|numeral|artigo|locu[cç][aã]o|express[aã]o)/i.test(name)) { cls = name.toLowerCase(); inDef = true; }
      else inDef = false;
      continue;
    }
    if (!inPt || !inDef || !l || l.length < 8 || SKIP.test(l)) continue;
    if (/^[\p{L}]+(?:[.·‧][\p{L}]+)+$/u.test(l)) continue; // separação silábica (sau.da.de)
    // linhas de definição: ignora a linha de flexão ("masculino singular de…" ainda é definição) e exemplos curtos
    if (/^(?:\(.*\)\s*)?[\p{L}\d"“(]/u.test(l) && defs.length < 3) defs.push({ cls, text: l.replace(/^\d+[.)]\s*/, "").replace(/\s+/g, " ") });
  }
  return defs;
}

export async function lookupWord(word, fetchImpl = fetch, timeoutMs = 5000) {
  const w = String(word || "").trim();
  if (!w) return null;
  const tries = [w, w.toLowerCase()].filter((x, i, a) => a.indexOf(x) === i);
  for (const t of tries) {
    try {
      const u = "https://pt.wiktionary.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&titles=" + encodeURIComponent(t);
      const res = await fetchImpl(u, { signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": "IsaacAssistente/1.0" } });
      if (!res.ok) continue;
      const d = await res.json();
      const page = Object.values(d?.query?.pages || {})[0];
      if (!page || page.missing !== undefined || !page.extract) continue;
      const defs = parseWiktionary(page.extract);
      if (!defs.length) continue;
      return { word: page.title || t, defs, url: "https://pt.wiktionary.org/wiki/" + encodeURIComponent(String(page.title || t).replace(/ /g, "_")) };
    } catch { /* tenta a próxima forma */ }
  }
  return null;
}

export function formatWordAnswer(r) {
  const lines = r.defs.map((d, i) => (d.cls && (i === 0 || d.cls !== r.defs[i - 1].cls) ? `(${d.cls}) ` : "") + `${i + 1}. ${d.text}`);
  return `**${r.word}** — ${lines.join(" ")}`;
}
