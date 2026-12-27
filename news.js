// Notícias do dia para o Isaac: manchetes de RSS públicos (G1, com Google Notícias como reserva).
const FEEDS = [
  "https://g1.globo.com/rss/g1/",
  "https://news.google.com/rss?hl=pt-BR&gl=BR&ceid=BR:pt-419"
];
const unxml = s => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

// Procura a imagem da matéria: media:content/thumbnail, enclosure ou <img> dentro da descrição. Só aceita https.
function findImage(block) {
  const raw = block.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const tries = [
    /<media:(?:content|thumbnail)\b[^>]*?\burl=["']([^"']+)["']/i,
    /<enclosure\b[^>]*?\burl=["']([^"']+)["'][^>]*?type=["']image/i,
    /<enclosure\b[^>]*?type=["']image[^>]*?\burl=["']([^"']+)["']/i,
    /<img\b[^>]*?\bsrc=["']([^"']+)["']/i
  ];
  for (const re of tries) {
    const u = (raw.match(re) || [])[1];
    if (u && /^https:\/\//i.test(u) && u.length < 500) return u;
  }
  return "";
}

export function parseRss(xml, max = 30) {
  const out = [];
  for (const m of String(xml || "").matchAll(/<item\b[\s\S]*?<\/item>/gi)) {
    const block = m[0];
    const title = unxml((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
    const link = unxml((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1]);
    const source = unxml((block.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1]);
    const date = unxml((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1]);
    if (title.length < 8 || !/^https?:\/\//i.test(link)) continue;
    out.push({ title: title.slice(0, 220), url: link, source: source || "", date, image: findImage(block) });
    if (out.length >= max) break;
  }
  return out;
}

// Quando o feed não traz foto, tenta pegar a imagem de capa (og:image) da própria página da matéria.
export function findOgImage(html, base) {
  const h = String(html || "").slice(0, 200000);
  const tag = h.match(/<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image)["'][^>]*>/i);
  const c = tag && (tag[0].match(/content=["']([^"']+)["']/i) || [])[1];
  if (!c) return "";
  try { const u = new URL(c.replace(/&amp;/g, "&"), base); return u.protocol === "https:" && u.href.length < 500 ? u.href : ""; } catch { return ""; }
}
async function addImages(items, fetchImpl) {
  const todo = items.filter(x => !x.image && !/news\.google\./i.test(x.url)).slice(0, 20);
  await Promise.all(todo.map(async it => {
    try {
      const r = await fetchImpl(it.url, { signal: AbortSignal.timeout(4000), headers: { "user-agent": "Mozilla/5.0 (compatible; IsaacBot/1.0)", accept: "text/html" } });
      if (r.ok) it.image = findOgImage(await r.text(), it.url);
    } catch { /* sem imagem */ }
  }));
  return items;
}

let cache = { at: 0, items: [] };
export async function fetchNews(fetchImpl = fetch, now = Date.now()) {
  if (cache.items.length && now - cache.at < 10 * 60_000) return cache.items;
  for (const url of FEEDS) {
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(6000), headers: { "user-agent": "Mozilla/5.0 IsaacAssistente/1.0", accept: "application/rss+xml, text/xml, */*" } });
      if (!r.ok) continue;
      const items = parseRss(await r.text(), 30);
      if (items.length) { await addImages(items, fetchImpl); cache = { at: now, items }; return items; }
    } catch { /* tenta o próximo */ }
  }
  return cache.items; // se tudo falhar, devolve o último que tinha (pode ser vazio)
}

const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[?!.,;:]+/g, " ").replace(/\s+/g, " ").trim();
export function parseNewsRequest(text) {
  const n = norm(text);
  if (!n || n.length > 60) return false;
  return /^(?:me )?(?:mostr[ae]|fal[ae]|diga|conta|traz|quero|tem|ha|quais sao|qual e)?\s*(?:as |os |umas )?(?:ultimas |principais )?(?:noticias|manchetes)(?: de hoje| do dia| agora| hoje| do brasil)?$/.test(n)
    || /^(?:o que (?:esta|ta) (?:acontecendo|rolando)|o que aconteceu hoje|novidades do dia|noticias)$/.test(n);
}

export function formatNews(items) {
  if (!items.length) return "Não consegui buscar as notícias agora. Tente de novo em instantes.";
  return "**Principais notícias agora:**\n" + items.slice(0, 8).map((x, i) => `${i + 1}. ${x.title}${x.source ? " — " + x.source : ""}`).join("\n");
}
