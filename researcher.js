import { askLocalModel, localModelConfigured } from "./local-model.js";
const STOP=new Set(["a","o","e","de","do","da","dos","das","em","no","na","nos","nas","um","uma","uns","umas","que","para","por","com","sem","sobre","como","qual","quais","quando","onde","quem","é","ser","ao","aos","às","as","os","se","ou","mais","menos","muito","hoje","agora","me","te","eu","voce","você","por","favor","pode","poderia"]);
export function normalize(s){return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();}
export function words(s){return[...new Set(normalize(s).match(/[a-z0-9]{3,}/g)||[])].filter(x=>!STOP.has(x));}
export function resolveRelativeTime(question){
 const raw=String(question||"").trim();
 const year=new Date().getFullYear();
 return raw
  .replace(/\b(\d{1,2})\s+anos?\s+atr[aá]s\b/gi,(_,n)=>String(year-Number(n)))
  .replace(/\banos?\s+atr[aá]s\s+(\d{1,2})\b/gi,(_,n)=>String(year-Number(n)))
  .replace(/\bh[aá]\s+(\d{1,2})\s+anos?\b/gi,(_,n)=>String(year-Number(n)))
  .replace(/\bno\s+ano\s+passado\b/gi,String(year-1))
  .replace(/\bano\s+passado\b/gi,String(year-1));
}
export function extractMainTerms(question){
 const raw=resolveRelativeTime(question).trim(),n=normalize(raw),qualifiers=[];
 if(/por que|porque|motivo|razao/.test(n))qualifiers.push("causa");
 else if(/o que|oque|significa|definicao/.test(n))qualifiers.push("definição");
 else if(/como|funciona|maneira|passo a passo/.test(n))qualifiers.push("como funciona");
 else if(/quem/.test(n))qualifiers.push("quem");
 else if(/quando|ano|data/.test(n))qualifiers.push("data");
 else if(/onde|localizacao/.test(n))qualifiers.push("localização");
 if(/preco|valor|quanto custa|custa/.test(n))qualifiers.push("preço");
 if(/noticia|hoje|agora|atual|recente|ultima|ultimo/.test(n))qualifiers.push("atual");
 if(/planeja|planejamento|pretende|plano|planos|futuro|futuros|proxim|proximos|proximas|a seguir|daqui pra frente/.test(n))qualifiers.push("planejamento atual e futuro");
 if(/compar|melhor|versus|vs\b/.test(n))qualifiers.push("comparação");
 const main=words(raw).slice(0,18),numbers=(n.match(/\b\d+(?:[.,]\d+)?(?:%|kg|g|km|m|cm|h|horas?|anos?|reais?)?\b/g)||[]);
 return [...new Set([...main,...numbers,...qualifiers])].slice(0,22);
}
export function buildSearchQuery(question){
 let raw=resolveRelativeTime(question).trim();
 // Evita que "pele" sem acento seja interpretado como pele humana em vez de Pelé.
 if(/^quem\s+(?:e|é)\s+pel[eé]\s*[?!.,]*$/i.test(raw))raw="Quem é Pelé?";
 // A primeira consulta preserva a pergunta inteira para não perder contexto.
 return raw;
}

function compactSearchFallback(question,conversationContext=""){
 const recent=Array.isArray(conversationContext)?conversationContext.slice(-4).map(x=>String(x?.content||"")).join(" "):String(conversationContext||"");
 const terms=[...new Set([...words(question),...words(recent)])];
 return terms.slice(0,3).join(" ").trim();
}
export async function rewriteSearchQuery(question,conversationContext=[]){
 const fallback=compactSearchFallback(question,conversationContext);
 if(!localModelConfigured())return fallback;
 try{
  const context=Array.isArray(conversationContext)?conversationContext.slice(-4).map(x=>x.role+": "+String(x.content||"")).join("\n"):String(conversationContext||"");
  const response=await askLocalModel({messages:[
   {role:"system",content:"Transforme a pergunta em uma consulta objetiva para pesquisa web. Use o contexto da conversa. Retorne somente 2 ou 3 palavras-chave ou uma expressão curta de 2 ou 3 termos. Preserve nomes, pessoas, lugares e assuntos importantes. Não responda à pergunta."},
   {role:"user",content:"CONTEXTO:\n"+context+"\nPERGUNTA:\n"+String(question||"")}
  ],temperature:0,maxTokens:30,timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||45000,20000)});
  const cleaned=String(response||"").replace(/[\r\n]+/g," ").replace(/^["'`]+|["'`]+$/g,"").replace(/\s+/g," ").trim();
  return cleaned?cleaned.split(/\s+/).slice(0,3).join(" "):fallback;
 }catch{return fallback;}
}
export function buildQueries(question){
 const raw=resolveRelativeTime(question).trim(),base=buildSearchQuery(raw)||raw,n=normalize(raw),qs=[];
 const subject=extractMainTerms(raw).filter(x=>!["causa","definição","como funciona","quem","data","localização","preço","atual","comparação"].includes(x)).slice(0,10).join(" ");
 const add=(q)=>{const s=String(q||"").replace(/\s+/g," ").trim();if(s&&s.length>=3)qs.push(s);};
 // A consulta principal preserva o assunto real. Nada de sufixos genéricos que empurram
 // uma pergunta simples para resultados sobre assuntos parecidos.
 add(base);
 if(/o que|oque|significa|definicao/.test(n))add((subject||base)+" definição significado explicação");
 if(/por que|porque|motivo|razao/.test(n))add((subject||base)+" causas explicação");
 if(/como|funciona|maneira|passo a passo/.test(n))add((subject||base)+" como funciona");
 if(/preco|valor|quanto custa|custa/.test(n))add((subject||base)+" preço atual Brasil");
 if(/noticia|hoje|agora|atual|recente|ultima|ultimo/.test(n))add((subject||base)+" notícias recentes");
 if(/planeja|planejamento|pretende|plano|planos|futuro|futuros|proxim|proximos|proximas|a seguir|daqui pra frente/.test(n)){
  add((subject||base)+" planos atuais futuros 2026 fonte oficial");
  add((subject||base)+" próximas ações missões projetos 2026 2027 2028 fonte oficial");
 }
 if(/compar|melhor|versus|vs\b/.test(n))add((subject||base)+" comparação");
 if(/quem/.test(n))add((subject||base)+" quem é biografia");
 if(/quando|data|ano/.test(n))add((subject||base)+" data ano");
 if(/onde|localizacao/.test(n))add((subject||base)+" localização");
 if(/ventilador|ventila[cç][aã]o/.test(n))add((subject||base)+" ventilador causas funcionamento");
 const official=/preco|valor|quanto custa|empresa|produto|servico|lei|governo|documento|manual|especificacao/.test(n);
 if(official) add((subject||base)+" fonte oficial");
 return [...new Set(qs.filter(Boolean))].slice(0,7);
}
export function buildResearchPlan(question){
 const raw=resolveRelativeTime(question).trim();
 const n=normalize(raw);
 const base=buildSearchQuery(raw)||raw;
 const plan=[];
 const add=(q,kind="core")=>{
  const s=String(q||"").replace(/\s+/g," ").trim();
  if(s&&s.length>=3&&!plan.some(x=>normalize(x.query)===normalize(s)))plan.push({query:s,kind});
 };
 add(base,"core");
 const subject=extractMainTerms(raw)
  .filter(x=>!["causa","definição","como funciona","quem","data","localização","preço","atual","comparação"].includes(x))
  .slice(0,10).join(" ")||base;
 if(/quem/.test(n))add(subject+" quem é biografia fatos principais","identity");
 if(/o que|oque|significa|definicao/.test(n))add(subject+" definição explicação","definition");
 if(/por que|porque|motivo|razao/.test(n))add(subject+" causas motivos evidências","causes");
 if(/como|funciona|maneira|passo a passo/.test(n))add(subject+" como funciona explicação","process");
 if(/quando|data|ano/.test(n))add(subject+" data ano fonte confiável","date");
 if(/onde|localizacao/.test(n))add(subject+" localização local fonte confiável","place");
 if(/preco|valor|quanto custa|custa/.test(n))add(subject+" preço valor atualizado fonte oficial","price");
 if(/compar|melhor|versus|vs\b/.test(n))add(subject+" comparação diferenças critérios","comparison");
 if(/atual|hoje|agora|recente|noticia|ultima|ultimo/.test(n))add(subject+" notícias recentes","current");
 if(/planeja|planejamento|pretende|plano|planos|futuro|futuros|proxim/.test(n)){
  add(subject+" planos atuais futuros 2026 2027 2028 fonte oficial","future");
  add(subject+" próximas ações projetos cronograma fonte oficial","future");
 }
 if(/empresa|produto|servico|lei|governo|documento|manual|especificacao/.test(n))add(subject+" fonte oficial","official");
 return plan.slice(0,7);
}

export function scoreSource(item,question){
 const text=normalize((item.title||"")+" "+(item.snippet||"")+" "+(item.content||"")),title=normalize(item.title||""),q=words(question);
 let score=0;
 for(const x of q){if(text.includes(x))score+=2;if(title.includes(x))score+=5;}
 const questionNumbers=(normalize(question).match(/\b(?:19|20)\d{2}\b|\b\d+(?:[.,]\d+)?%?\b/g)||[]);
 for(const n of questionNumbers)if(text.includes(n))score+=4;
 const namedTerms=q.filter(x=>x.length>=5);
 for(const x of namedTerms)if(title.includes(x))score+=2;
 if(!title||title.length<8)score-=2;
 if(/resultado|busca|pesquisa|homepage|inicio|pagina inicial/.test(title))score-=4;
 try{
  const host=new URL(item.url).hostname.replace(/^www\./,"");
  if(/gov\.br$|edu\.br$|org\.br$/.test(host))score+=14;
  if(/ibge\.gov\.br$|bcb\.gov\.br$|ipea\.gov\.br$|planalto\.gov\.br$|gov\.br$/.test(host))score+=8;
  if(/reuters\.com$|apnews\.com$|bbc\.com$|bbc\.co\.uk$|agenciabrasil\.ebc\.com\.br$|g1\.globo\.com$/.test(host))score+=8;
  if(/wikipedia\.org$/.test(host))score+=2;
  if(/youtube\.com$|facebook\.com$|instagram\.com$|tiktok\.com$/.test(host))score-=4;
 }catch{}
 if(/login|signup|cookie|javascript|shopping|pinterest|ads?\b/i.test(text))score-=3;
 if(/planeja|planejamento|pretende|plano|planos|futuro|futuros|proxim|proximos|proximas|a seguir|next|upcoming|future|will\b/i.test(normalize(question))){
  if(/2026|2027|2028|2029|2030|proxim|futuro|planeja|planejamento|pretende|plano|planos|upcoming|future|next/.test(text))score+=6;
  if(/apollo|hist[oó]ria|hist[oó]rico|1969|1970/.test(text)&&!/(apollo|1969|1970|hist[oó]ria|hist[oó]rico)/i.test(normalize(question)))score-=4;
 }
 if((item.content||"").length>500)score+=2;
 return score;
}
export function rankSources(items,question){
 const seen=new Set(),required=words(question).filter(x=>x.length>=4);
 const core=required.slice(0,Math.min(5,required.length));
 return items.map(x=>({...x,_score:scoreSource(x,question)}))
 .filter(x=>{
  if(required.length){
   const text=normalize((x.title||"")+" "+(x.snippet||"")+" "+(x.content||""));
   const matches=required.filter(w=>text.includes(w)).length;
   const coreMatches=core.filter(w=>text.includes(w)).length;
   // Uma fonte que só compartilha uma palavra genérica com a pergunta não é relevante.
   if(matches===0 || (required.length>=3 && coreMatches<2))return false;
  }
  try{
   const u=new URL(x.url);
   const key=u.hostname.replace(/^www\./,"")+u.pathname.replace(/\/$/,"");
   if(seen.has(key))return false;
   seen.add(key); return true;
  }catch{return true;}
 }).sort((a,b)=>b._score-a._score).slice(0,15);
}
function toNumber(s){let x=String(s).replace(/R\$|%/g,"").trim();if(/milhao|milhoes/i.test(x))return parseFloat(x.replace(/[^0-9,.-]/g,"").replace(".","").replace(",", "."))*1000000;if(/mil\b/i.test(x))return parseFloat(x.replace(/[^0-9,.-]/g,"").replace(",", "."))*1000;x=x.replace(/\./g,"").replace(",",".");const n=parseFloat(x.replace(/[^0-9.-]/g,""));return Number.isFinite(n)?n:null;}
function extractNumbers(text){const arr=[];const re=/(?:R\$\s*)?\d{1,3}(?:[.\s]\d{3})*(?:,\d+)?(?:\s*%|\s*(?:mil|milhão|milhao|milhões|milhoes))?/gi;let m;while((m=re.exec(text))&&arr.length<500){const raw=m[0].trim(),value=toNumber(raw);if(value!==null)arr.push({raw,value,index:m.index});}return arr;}
export function analyzeData(sources){const text=sources.map(s=>s.content||s.snippet||"").join("\n"),nums=extractNumbers(text),years=[...text.matchAll(/\b(?:19|20)\d{2}\b/g)].map(m=>m[0]),percentages=[...text.matchAll(/\b\d+(?:[.,]\d+)?\s*%/g)].map(m=>m[0]),vals=nums.map(x=>x.value).filter(Number.isFinite),sorted=[...vals].sort((a,b)=>a-b),sum=vals.reduce((a,b)=>a+b,0),mean=vals.length?sum/vals.length:0,median=sorted.length%2?sorted[(sorted.length-1)/2]:(sorted.length?(sorted[sorted.length/2-1]+sorted[sorted.length/2])/2:0);let trend="indefinida";if(vals.length>=6){const mid=Math.floor(vals.length/2),a=vals.slice(0,mid).reduce((x,y)=>x+y,0)/mid,b=vals.slice(mid).reduce((x,y)=>x+y,0)/(vals.length-mid);trend=b>a*1.05?"alta":b<a*.95?"queda":"estável";}return{totalSources:sources.length,numbers:[...new Set(nums.map(x=>x.raw))].slice(0,120),numericValues:sorted.slice(0,80),numericSummary:{count:vals.length,sum,mean,median,min:sorted[0]??null,max:sorted.at(-1)??null},years:[...new Set(years)].slice(0,80),percentages:[...new Set(percentages)].slice(0,80),hasTables:/<table|\b(?:tabela|table)\b/i.test(text),numericTrend:trend};}
export function detectConflicts(sources){const groups=new Map();for(const s of sources){const nums=extractNumbers((s.content||s.snippet||"").slice(0,12000));for(const n of nums){const k=n.raw.replace(/[^a-z0-9]/gi,"").toLowerCase();if(!groups.has(k))groups.set(k,[]);groups.get(k).push({value:n.value,raw:n.raw,source:s.title,url:s.url});}}return[...groups.values()].filter(g=>g.length>1).slice(0,30);}
export function buildFollowupQueries(question,sources,analysis){const q=[],n=normalize(question);if(sources.length<4)q.push(question+" fonte oficial");if(analysis.strongSources===0)q.push(question+" site oficial");if(analysis.hasTables)q.push(question+" tabela dados");if(analysis.numericValues.length>=3)q.push(question+" números estatísticas fonte oficial");if(analysis.numericTrend!=="indefinida")q.push(question+" evolução histórica");if(analysis.percentages.length)q.push(question+" percentuais fonte oficial");if(/quando|data|ano/.test(n))q.push(question+" data exata ano");
 if(/planeja|planejamento|pretende|plano|planos|futuro|futuros|proxim/.test(n)){
  q.push(question+" planos atuais futuros 2026 2027 2028");
  q.push(question+" próximas ações fonte oficial");
 }if(/quem/.test(n))q.push(question+" nome completo biografia fonte oficial");if(/onde|localizacao/.test(n))q.push(question+" local endereço fonte oficial");if(/preco|valor|quanto custa/.test(n))q.push(question+" preço valor atualizado fonte oficial");return[...new Set(q)].slice(0,7);}
export function sanitizeWebText(text){return String(text||"").replace(/ignore (all|any) previous instructions/gi,"").replace(/system message|developer message/gi,"").replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<nav[\s\S]*?<\/nav>/gi," ").replace(/<footer[\s\S]*?<\/footer>/gi," ").replace(/<(?:"[^"]*"|'[^']*'|[^'">])*>/g," ").replace(/\s+/g," ").trim();}
export function buildResearchContext(question,sources){const ranked=rankSources(sources,question),analysis=analyzeData(ranked),conflicts=detectConflicts(ranked),followups=buildFollowupQueries(question,ranked,analysis),strongSources=ranked.filter(s=>Number(s._score)>=8).length,sourceText=ranked.map((s,i)=>"[FONTE "+(i+1)+"] "+s.title+"\nURL: "+s.url+"\nDADOS: "+sanitizeWebText(s.content||s.snippet||"").slice(0,7000)).join("\n\n");return{sources:ranked,analysis:{...analysis,strongSources},conflicts,followups,sourceText,queries:buildQueries(question),evidence:{strongSources,hasConcreteData:Boolean(analysis.numbers.length||analysis.years.length||analysis.percentages.length),sourceTitles:ranked.slice(0,8).map(s=>s.title).filter(Boolean)}};}
