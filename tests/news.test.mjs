import test from "node:test";
import assert from "node:assert/strict";
import { findOgImage, parseRss, parseNewsRequest, formatNews, fetchNews } from "../news.js";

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
  const f = async url => { if (!/rss/.test(url)) return { ok: false }; calls++; if (calls === 1) throw new Error("fora"); return { ok: true, text: async () => XML }; };
  const items = await fetchNews(f, 9e12);
  assert.equal(items.length, 2);
  assert.equal(calls, 2);
  assert.match(formatNews(items), /1\. Governo anuncia/);
  assert.match(formatNews([]), /Não consegui/);
});
test("pega a imagem da matéria (só https)", () => {
  const x = `<rss><channel>
<item><title>Matéria com imagem na mídia</title><link>https://g1.globo.com/1</link><media:content url="https://s2.glbimg.com/a.jpg" medium="image"/></item>
<item><title>Matéria com imagem na descrição</title><link>https://g1.globo.com/2</link><description><![CDATA[<img src="https://s2.glbimg.com/b.jpg" /> texto]]></description></item>
<item><title>Matéria com imagem insegura</title><link>https://g1.globo.com/3</link><media:content url="http://x.com/c.jpg"/></item>
<item><title>Matéria sem nenhuma imagem</title><link>https://g1.globo.com/4</link></item></channel></rss>`;
  const it = parseRss(x);
  assert.equal(it[0].image, "https://s2.glbimg.com/a.jpg");
  assert.equal(it[1].image, "https://s2.glbimg.com/b.jpg");
  assert.equal(it[2].image, "");
  assert.equal(it[3].image, "");
});
import { findOgImage } from "../news.js";
test("pega og:image da página da matéria", () => {
  assert.equal(findOgImage('<head><meta property="og:image" content="https://x.com/a.jpg"></head>', "https://x.com/p"), "https://x.com/a.jpg");
  assert.equal(findOgImage('<meta content="/img/b.jpg" name="twitter:image">', "https://x.com/p"), "https://x.com/img/b.jpg");
  assert.equal(findOgImage('<meta property="og:image" content="http://x.com/a.jpg">', "https://x.com/p"), "");
});
test("pega a imagem de capa (og:image) da página, só https", () => {
  assert.equal(findOgImage('<meta property="og:image" content="https://x.com/a.jpg">', "https://x.com/m"), "https://x.com/a.jpg");
  assert.equal(findOgImage('<meta property="og:image" content="/a.jpg">', "https://x.com/m"), "https://x.com/a.jpg");
  assert.equal(findOgImage('<meta property="og:image" content="http://x.com/a.jpg">', "https://x.com/m"), "");
  assert.equal(findOgImage("<html></html>", "https://x.com/m"), "");
});
