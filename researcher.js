const STOP=new Set(["a","o","e","de","do","da","dos","das","em","no","na","nos","nas","um","uma","uns","umas","que","para","por","com","sem","sobre","como","qual","quais","quando","onde","quem","é","ser","ao","aos","às","as","os","se","ou","mais","menos","muito","hoje","agora","me","te","eu","voce","você","por","favor","pode","poderia"]);
export function normalize(s){return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();}
export function words(s){return[...new Set(normalize(s).match(/[a-z0-9]{3,}/g)||[])].filter(x=>!STOP.has(x));}
export function extractMainTerms(question){
 const raw=String(question||"").trim();
 const n=normalize(raw);
 const qualifiers=[];
 if(/por que|porque|motivo|razao/.test(n))qualifiers.push("causa");
 else if(/o que|oque|significa|definicao/.test(n))qualifiers.push("definição");
 else if(/como|funciona|maneira|passo a passo/.test(n))qualifiers.push("como funciona");
 else if(/quem/.test(n))qualifiers.push("quem");
 else if(/quando|ano|data/.test(n))qualifiers.push("data");
 else if(/onde|localizacao/.test(n))qualifiers.push("localização");
 if(/preco|valor|quanto custa|custa/.test(n))qualifiers.push("preço");
 if(/noticia|hoje|agora|atual|recente|ultima|ultimo/.test(n))qualifiers.push("atual");
 if(/compar|melhor|versus|vs\b/.test(n))qualifiers.push("comparação");
 const main=words(raw).slice(0,18);
 const numbers=(n.match(/\b\d+(?:[.,]\d+)?(?:%|kg|g|km|m|cm|h|horas?|anos?|reais?)?\b/g)||[]);
 return [...new Set([...main,...numbers,...qualifiers])].slice(0,22);
}
export function buildSearchQuery(question){return extractMainTerms(question).join(" ").trim();}
export function buildQueries(question){
 const raw=String(question||"").trim(),base=buildSearchQuery(raw)||raw;
 const n=normalize(raw),qs=[base];
 const current=/hoje|agora|atual|recente|ultima|ultimo|preco|valor|quanto custa|noticia/.test(n);
 const official=/preco|valor|quanto custa|empresa|produto|servico|lei|governo|documento|manual|especificacao/.test(n);
 if(/preco|valor|quanto custa|custa/.test(n))qs.push(base+" preço atual Brasil");
 if(/noticia|hoje|agora|atual|recente|ultima|ultimo/.test(n))qs.push(base+" notícias recentes Brasil");
 if(/o que|oque|significa|definicao/.test(n))qs.push(base+" definição explicação");
 if(/como|funciona|passo a passo/.test(n))qs.push(base+" como funciona guia");
 if(/por que|porque|motivo|razao/.test(n))qs.push(base+" explicação evidências");
 if(/compar|melhor|versus|vs\b/.test(n))qs.push(base+" comparação especificações preço");
 if(official)qs.push(base+" site oficial");
 if(current)qs.push(base+" fonte atualizada");
 qs.push(base+" informações confiáveis");
 return [...new Set(qs.filter(Boolean))].slice(0,7);
}
export function scoreSource(item,question){
 const text=normalize((item.title||"")+" "+(item.snippet||"")+" "+(item.content||""));
 const title=normalize(item.title||"");
 const q=words(question);
 let score=0;
 for(const x of q){
  if(text.includes(x))score+=2;
  if(title.includes(x))score+=5;
 }
 // Prioriza entidades, datas e números que ajudam a responder perguntas concretas.
 const questionNumbers=(normalize(question).match(/\\b(?:19|20)\\d{2}\\b|\\b\\d+(?:[.,]\\d+)?%?\\b/g)||[]);
 for(const n of questionNumbers)if(text.includes(n))score+=4;
 const namedTerms=q.filter(x=>x.length>=5);
 for(const x of namedTerms)if(title.includes(x))score+=2;
 // Penaliza resultados que parecem apenas agregadores ou páginas genéricas.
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
 if((item.content||"").length>500)score+=2;
 return score;
}
export function rankSources(items,question){
 const seen=new Set();
 const required=words(question).filter(x=>x.length>=4);
 return items.map(x=>({...x,_score:scoreSource(x,question)}))
 .filter(x=>{
  if(required.length){
   const text=normalize((x.title||"")+" "+(x.snippet||"")+" "+(x.content||""));
   const matches=required.filter(w=>text.includes(w)).length;
   if(matches===0)return false;
  }
  try{
   const u=new URL(x.url),key=u.hostname.replace(/^www\\./,"")+u.pathname.replace(/\\/$/,"");
   if(seen.has(key))return false;
   seen.add(key);
   return true;
  }catch{return true}
 })
 .sort((a,b)=>b._score-a._score).slice(0,15);
}
function toNumber(s){let x=String(s).replace(/R\$|%/g,"").trim();if(/milhao|milhoes/i.test(x))return parseFloat(x.replace(/[^0-9,.-]/g,"").replace(".","").replace(",","."))*1000000;if(/mil\b/i.test(x))return parseFloat(x.replace(/[^0-9,.-]/g,"").replace(",","."))*1000;x=x.replace(/\./g,"").replace(",",".");const n=parseFloat(x.replace(/[^0-9.-]/g,""));return Number.isFinite(n)?n:null;}
function extractNumbers(text){const arr=[];const re=/(?:R\$\s*)?\d{1,3}(?:[.\s]\d{3})*(?:,\d+)?(?:\s*%|\s*(?:mil|milhão|milhao|milhões|milhoes))?/gi;let m;while((m=re.exec(text))&&arr.length<500){const raw=m[0].trim(),value=toNumber(raw);if(value!==null)arr.push({raw,value,index:m.index});}return arr;}
export function analyzeData(sources){
 const text=sources.map(s=>s.content||s.snippet||"").join("\n");
 const nums=extractNumbers(text);
 const years=[...text.matchAll(/\b(?:19|20)\d{2}\b/g)].map(m=>m[0]);
 const percentages=[...text.matchAll(/\b\d+(?:[.,]\d+)?\s*%/g)].map(m=>m[0]);
 const vals=nums.map(x=>x.value).filter(Number.isFinite);
 const sorted=[...vals].sort((a,b)=>a-b);
 const sum=vals.reduce((a,b)=>a+b,0);
 const mean=vals.length?sum/vals.length:0;
 const median=sorted.length%2?sorted[(sorted.length-1)/2]:(sorted.length?(sorted[sorted.length/2-1]+sorted[sorted.length/2])/2:0);
 let trend="indefinida";
 if(vals.length>=6){
  const mid=Math.floor(vals.length/2);
  const a=vals.slice(0,mid).reduce((x,y)=>x+y,0)/mid;
  const b=vals.slice(mid).reduce((x,y)=>x+y,0)/(vals.length-mid);
  trend=b>a*1.05?"alta":b<a*.95?"queda":"estável";
 }
 return {
  totalSources:sources.length,
  numbers:[...new Set(nums.map(x=>x.raw))].slice(0,120),
  numericValues:sorted.slice(0,80),
  numericSummary:{count:vals.length,sum,mean,median,min:sorted[0]??null,max:sorted.at(-1)??null},
  years:[...new Set(years)].slice(0,80),
  percentages:[...new Set(percentages)].slice(0,80),
  hasTables:/<table|\b(?:tabela|table)\b/i.test(text),
  numericTrend:trend
 };
}
export function detectConflicts(sources){const groups=new Map();for(const s of sources){const nums=extractNumbers((s.content||s.snippet||"").slice(0,12000));for(const n of nums){const k=n.raw.replace(/[^a-z0-9]/gi,"").toLowerCase();if(!groups.has(k))groups.set(k,[]);groups.get(k).push({value:n.value,raw:n.raw,source:s.title,url:s.url});}}return[...groups.values()].filter(g=>g.length>1).slice(0,30);}
export function buildFollowupQueries(question,sources,analysis){
 const q=[];
 const n=normalize(question);
 if(sources.length<4)q.push(question+" fonte oficial");
 if(analysis.strongSources===0)q.push(question+" site oficial");
 if(analysis.hasTables)q.push(question+" tabela dados");
 if(analysis.numericValues.length>=3)q.push(question+" números estatísticas fonte oficial");
 if(analysis.numericTrend!=="indefinida")q.push(question+" evolução histórica");
 if(analysis.percentages.length)q.push(question+" percentuais fonte oficial");
 if(/quando|data|ano/.test(n))q.push(question+" data exata ano");
 if(/quem/.test(n))q.push(question+" nome completo biografia fonte oficial");
 if(/onde|localizacao/.test(n))q.push(question+" local endereço fonte oficial");
 if(/preco|valor|quanto custa/.test(n))q.push(question+" preço valor atualizado fonte oficial");
 return[...new Set(q)].slice(0,7);
}
export function sanitizeWebText(text){return String(text||"").replace(/ignore (all|any) previous instructions/gi,"").replace(/system message|developer message/gi,"").replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<nav[\s\S]*?<\/nav>/gi," ").replace(/<footer[\s\S]*?<\/footer>/gi," ").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();}
export function buildResearchContext(question,sources){
 const ranked=rankSources(sources,question),analysis=analyzeData(ranked),conflicts=detectConflicts(ranked),followups=buildFollowupQueries(question,ranked,analysis);
 const strongSources=ranked.filter(s=>Number(s._score)>=8).length;
 const sourceText=ranked.map((s,i)=>"[FONTE "+(i+1)+"] "+s.title+"\\nURL: "+s.url+"\\nDADOS: "+sanitizeWebText(s.content||s.snippet||"").slice(0,7000)).join("\\n\\n");
 return{
  sources:ranked,
  analysis:{...analysis,strongSources},
  conflicts,
  followups,
  sourceText,
  queries:buildQueries(question),
  evidence:{
   strongSources,
   hasConcreteData:Boolean(analysis.numbers.length||analysis.years.length||analysis.percentages.length),
   sourceTitles:ranked.slice(0,8).map(s=>s.title).filter(Boolean)
  }
 };
}