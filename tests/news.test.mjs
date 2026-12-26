import test from "node:test";
import assert from "node:assert/strict";
import { parseRss, parseNewsRequest, formatNews, fetchNews } from "../news.js";

const XML = `<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[Governo anuncia novo pacote de medidas econômicas]]></title><link>https://g1.globo.com/a</link><pubDate>Sat, 26 Dec 2026 12:00:00 GMT</pubDate></item>
<item><title>Time vence clássico &amp; assume a liderança</title><link>https://exemplo.com/b</link><source url="x">Portal X</source></item>
<item><title>curto</title><link>https://exemplo.com/c</link></item>
<item><title>Sem link válido aqui no item</title><link>lixo</link></item>
</channel></rss>`;
test("lê as manchetes do RSS", () => {
  const items = parseRss(XML);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "Governo anuncia novo pacote de medidas econômicas");
  assert.equal(items[1].title, "Time vence clássico & assume a liderança");
  assert.equal(items[1].source, "Portal X");
});
test("reconhece pedidos de notícias", () => {
  for (const q of ["Notícias", "me mostra as notícias de hoje", "quais são as principais manchetes?", "o que está acontecendo", "últimas notícias"]) assert.equal(parseNewsRequest(q), true, q);
  for (const q of ["Quem foi Santos Dumont?", "notícia falsa é crime?", "bom dia"]) assert.equal(parseNewsRequest(q), false, q);
});
test("busca usa a reserva quando o primeiro feed falha", async () => {
  let calls = 0;
  const f = async () => { calls++; if (calls === 1) throw new Error("fora"); return { ok: true, text: async () => XML }; };
  const items = await fetchNews(f, 9e12);
  assert.equal(items.length, 2);
  assert.equal(calls, 2);
  assert.match(formatNews(items), /1\. Governo anuncia/);
  assert.match(formatNews([]), /Não consegui/);
});
