import http from "node:http";
import { URL } from "node:url";

const PORT = process.env.PORT || 3000;
const HOST = "0.0.0.0";

const PROVIDERS = [
  { name: "Groq", key: "GROQ_API_KEY", url: "https://api.groq.com/openai/v1/chat/completions", model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile" },
  { name: "OpenRouter", key: "OPENROUTER_API_KEY", url: "https://openrouter.ai/api/v1/chat/completions", model: process.env.OPENROUTER_MODEL || "openai/gpt-oss-120b" }
];

const SYSTEM = "Você é Orion, um assistente de pesquisa em português do Brasil. Use as fontes fornecidas quando existirem e cite-as como [1], [2]. Não invente fatos, links ou números. Diferencie fato, inferência e incerteza. Quando a pergunta depender de informação atual, priorize fontes recentes. Responda de forma direta, útil e organizada.";

function json(res, status, data) {
  res.writeHead(status, {"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type","Access-Control-Allow-Methods":"GET,POST,OPTIONS"});
  res.end(JSON.stringify(data));
}
async function readBody(req) {
  let raw=""; for await (const c of req) raw+=c;
  if(raw.length>1000000) throw new Error("Mensagem muito grande.");
  return raw?JSON.parse(raw):{};
}
function clean(s){return String(s||"").replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]+>/g," ").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/\s+/g," ").trim();}
function entities(s){return String(s).replace(/&quot;/g,'"').replace(/&#x27;/g,"'").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">");}

async function searchWeb(query){
  const q=encodeURIComponent(query);
  const targets=[
    "https://html.duckduckgo.com/html/?q="+q,
    "https://www.google.com/search?q="+q+"&hl=pt-BR"
  ];
  let html="";
  for(const url of targets){
    try{const r=await fetch(url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; OrionResearch/1.0)"},signal:AbortSignal.timeout(8000)});if(r.ok){html=await r.text();if(html.length>1000)break;}}catch{}
  }
  const out=[], re=/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while((m=re.exec(html))&&out.length<8){
    let url=entities(m[1]), title=clean(entities(m[2]));
    if(url.startsWith("//"))url="https:"+url;
    if(!/^https?:\/\//i.test(url)||/duckduckgo\.com|google\.com/i.test(url)||title.length<4)continue;
    if(!out.some(x=>x.url===url))out.push({title:title.slice(0,180),url});
  }
  if(!out.length){
    try{
      const r=await fetch("https://api.duckduckgo.com/?q="+q+"&format=json&no_html=1&skip_disambig=1");
      const d=await r.json();
      if(d.AbstractURL)out.push({title:d.Heading||query,url:d.AbstractURL,snippet:d.AbstractText||""});
      for(const t of (d.RelatedTopics||[]).slice(0,6))if(t.FirstURL)out.push({title:t.Text?.slice(0,180)||"Resultado",url:t.FirstURL,snippet:t.Text||""});
    }catch{}
  }
  return out;
}

async function fetchPages(results){
  const out=[];
  for(const item of results.slice(0,5)){
    try{
      const r=await fetch(item.url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; OrionResearch/1.0)"},signal:AbortSignal.timeout(7000)});
      const type=r.headers.get("content-type")||"";
      if(!r.ok||(!type.includes("text/html")&&!type.includes("text/plain")))continue;
      const content=clean(await r.text()).slice(0,9000);
      if(content.length>100)out.push({...item,content});
    }catch{}
  }
  return out;
}

async function askCompat(p,messages){
  const key=process.env[p.key]; if(!key)return null;
  const headers={"Content-Type":"application/json","Authorization":"Bearer "+key};
  if(p.name==="OpenRouter"){headers["HTTP-Referer"]=process.env.APP_URL||"http://localhost:3000";headers["X-Title"]="Orion Pesquisador";}
  const r=await fetch(p.url,{method:"POST",headers,body:JSON.stringify({model:p.model,messages,temperature:.2,max_tokens:1800})});
  if(!r.ok)throw new Error(p.name+" HTTP "+r.status);
  const d=await r.json(); return d.choices?.[0]?.message?.content||"";
}
async function askGemini(messages){
  const key=process.env.GEMINI_API_KEY;if(!key)return null;
  const model=process.env.GEMINI_MODEL||"gemini-2.5-flash";
  const contents=messages.filter(x=>x.role!=="system").map(x=>({role:x.role==="assistant"?"model":"user",parts:[{text:x.content}]}));
  const system=messages.find(x=>x.role==="system")?.content||"";
  const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent?key="+encodeURIComponent(key),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({systemInstruction:{parts:[{text:system}]},contents,generationConfig:{temperature:.2,maxOutputTokens:1800}})});
  if(!r.ok)throw new Error("Gemini HTTP "+r.status);
  const d=await r.json();return d.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("")||"";
}

async function answer(question,history,sources){
  const sourceText=sources.length?sources.map((s,i)=>"["+(i+1)+"] "+s.title+"\nURL: "+s.url+"\nConteúdo: "+(s.content||s.snippet||"")).join("\n\n"):"Nenhuma fonte encontrada.";
  const messages=[{role:"system",content:SYSTEM},...(Array.isArray(history)?history.slice(-8).filter(x=>x&&(x.role==="user"||x.role==="assistant")).map(x=>({role:x.role,content:String(x.content).slice(0,5000)})):[]),{role:"user",content:"Pergunta: "+question+"\n\nFONTES:\n"+sourceText}];
  const errors=[];
  for(const p of PROVIDERS){try{const a=await askCompat(p,messages);if(a)return{answer:a,provider:p.name};}catch(e){errors.push(e.message);}}
  try{const a=await askGemini(messages);if(a)return{answer:a,provider:"Gemini"};}catch(e){errors.push(e.message);}
  if(sources.length)return{answer:"Encontrei estas fontes, mas nenhuma chave de modelo de IA está configurada no servidor.\n\n"+sources.slice(0,5).map((s,i)=>(i+1)+". "+s.title+"\n"+s.url).join("\n\n"),provider:"Pesquisa sem modelo"};
  throw new Error("Nenhum resultado ou provedor disponível. "+errors.join(" | "));
}

http.createServer(async(req,res)=>{
  if(req.method==="OPTIONS")return json(res,204,{});
  try{
    const u=new URL(req.url,"http://localhost");
    if(u.pathname==="/api/health")return json(res,200,{ok:true,search:true,providers:[...PROVIDERS.map(p=>({name:p.name,configured:!!process.env[p.key],model:p.model})),{name:"Gemini",configured:!!process.env.GEMINI_API_KEY,model:process.env.GEMINI_MODEL||"gemini-2.5-flash"}]});
    if(u.pathname==="/api/search"&&req.method==="GET"){const q=u.searchParams.get("q")?.trim();if(!q)return json(res,400,{error:"Informe uma pesquisa."});return json(res,200,{query:q,results:await searchWeb(q)});}
    if(u.pathname==="/api/chat"&&req.method==="POST"){
      const b=await readBody(req),q=String(b.question||"").trim();if(!q)return json(res,400,{error:"Escreva uma pergunta."});
      const raw=b.search===false?[]:await searchWeb(q),pages=await fetchPages(raw),sources=pages.length?pages:raw;
      const a=await answer(q,b.history||[],sources);
      return json(res,200,{answer:a.answer,provider:a.provider,searched:b.search!==false,sources:sources.slice(0,8).map(s=>({title:s.title,url:s.url}))});
    }
    if(u.pathname==="/"){res.writeHead(200,{"Content-Type":"text/plain; charset=utf-8"});return res.end("Orion Pesquisador online.");}
    return json(res,404,{error:"Rota não encontrada."});
  }catch(e){return json(res,500,{error:e.message||"Erro interno."});}
}).listen(PORT,HOST,()=>console.log("Orion Pesquisador rodando na porta "+PORT));