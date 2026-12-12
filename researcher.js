const STOP=new Set(["a","o","e","de","do","da","dos","das","em","no","na","nos","nas","um","uma","uns","umas","que","para","por","com","sem","sobre","como","qual","quais","quando","onde","quem","é","ser","ao","aos","às","as","os","se","ou","mais","menos","muito","muita","muitos","muitas","hoje","agora"]);

export function normalize(s){return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();}
export function words(s){return [...new Set(normalize(s).match(/[a-z0-9]{3,}/g)||[])].filter(x=>!STOP.has(x));}

export function buildQueries(question){
 const w=words(question),base=question.trim(),q=[base];
 if(w.length>3)q.push(w.slice(0,10).join(" ")+" dados fontes");
 if(/preço|preco|valor|quanto custa/i.test(question))q.push(base+" preço atual");
 if(/notícia|noticia|hoje|agora|atual|recente|últim|ultim/i.test(question))q.push(base+" notícias recentes");
 if(/compar|melhor|versus|vs\b/i.test(question))q.push(base+" comparação especificações");
 if(/estatística|estatistica|dados|número|numero|percent|crescimento|queda/i.test(question))q.push(base+" estatísticas dados oficiais");
 return [...new Set(q)].slice(0,5);
}

export function scoreSource(item,question){
 const text=normalize((item.title||"")+" "+(item.snippet||"")+" "+question),q=words(question);let score=0;
 for(const x of q)if(text.includes(x))score+=2;
 try{const host=new URL(item.url).hostname.replace(/^www\./,"");
  if(/gov\.br$|edu\.br$|ibge\.gov\.br$|bcb\.gov\.br$|ipea\.gov\.br$/.test(host))score+=10;
  if(/reuters\.com$|apnews\.com$|bbc\.com$|bbc\.co\.uk$/.test(host))score+=5;
  if(/wikipedia\.org$/.test(host))score+=2;
 }catch{}
 if(/login|signup|cookie|javascript/i.test(text))score-=2;
 return score;
}
export function rankSources(items,question){
 const seen=new Set();
 return items.map(x=>({...x,_score:scoreSource(x,question)})).filter(x=>{
  try{const u=new URL(x.url);const key=u.hostname+u.pathname;if(seen.has(key))return false;seen.add(key);return true;}catch{return true;}
 }).sort((a,b)=>b._score-a._score).slice(0,12);
}

function toNumber(s){
 let x=String(s).replace(/R\$|%/g,"").trim();
 if(/milhão|milhao|milhões|milhoes/i.test(x))return parseFloat(x.replace(/[^0-9,.-]/g,"").replace(".","").replace(",", "."))*1000000;
 if(/mil\b/i.test(x))return parseFloat(x.replace(/[^0-9,.-]/g,"").replace(",", "."))*1000;
 x=x.replace(/\./g,"").replace(",",".");
 const n=parseFloat(x.replace(/[^0-9.-]/g,""));return Number.isFinite(n)?n:null;
}
function extractNumbers(text){
 const arr=[];const re=/(?:R\$\s*)?\d{1,3}(?:[.\s]\d{3})*(?:,\d+)?(?:\s*%|\s*(?:mil|milhão|milhao|milhões|milhoes))?/gi;let m;
 while((m=re.exec(text))&&arr.length<120){const raw=m[0].trim(),value=toNumber(raw);if(value!==null)arr.push({raw,value,index:m.index});}
 return arr;
}
export function analyzeData(sources){
 const text=sources.map(s=>s.content||s.snippet||"").join("\n"),nums=extractNumbers(text);
 const years=[...text.matchAll(/\b(?:19|20)\d{2}\b/g)].map(m=>m[0]),percentages=[...text.matchAll(/\b\d+(?:[.,]\d+)?\s*%/g)].map(m=>m[0]);
 const unique=[...new Set(years)], sorted=[...nums].sort((a,b)=>a.value-b.value);
 let trend="indefinida";
 if(nums.length>=4){const first=nums.slice(0,Math.min(5,nums.length)), last=nums.slice(-Math.min(5,nums.length));const a=first.reduce((s,x)=>s+x.value,0)/first.length,b=last.reduce((s,x)=>s+x.value,0)/last.length;trend=b>a*1.05?"alta":b<a*.95?"queda":"estável";}
 return {totalSources:sources.length,numbers:[...new Set(nums.map(x=>x.raw))].slice(0,60),numericValues:sorted.slice(0,30),years:[...new Set(unique)].slice(0,30),percentages:[...new Set(percentages)].slice(0,30),hasTables:/<table|\b(?:tabela|table)\b/i.test(text),numericTrend:trend};
}
export function detectConflicts(sources){
 const groups=new Map();
 for(const s of sources){const nums=extractNumbers((s.content||s.snippet||"").slice(0,9000));for(const n of nums){const key=Math.round(n.value/Math.max(1,Math.abs(n.value)) * 100);if(!groups.has(key))groups.set(key,[]);groups.get(key).push({value:n.value,source:s.title,url:s.url,raw:n.raw});}}
 return [...groups.values()].filter(g=>g.length>1).slice(0,20);
}
export function buildFollowupQueries(question,sources,analysis){
 const q=[];
 if(sources.length<3)q.push(question+" fonte oficial");
 if(analysis.hasTables)q.push(question+" tabela dados");
 if(analysis.numericValues.length>=3)q.push(question+" números estatísticas fonte oficial");
 if(analysis.numericTrend==="alta"||analysis.numericTrend==="queda")q.push(question+" evolução histórica");
 return [...new Set(q)].slice(0,3);
}
export function sanitizeWebText(text){
 return String(text||"").replace(/ignore (all|any) previous instructions/gi,"").replace(/system message|developer message/gi,"").replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/\s+/g," ").trim();
}
export function buildResearchContext(question,sources){
 const ranked=rankSources(sources,question),analysis=analyzeData(ranked),conflicts=detectConflicts(ranked),followups=buildFollowupQueries(question,ranked,analysis);
 const sourceText=ranked.map((s,i)=>"[FONTE "+(i+1)+"] "+s.title+"\nURL: "+s.url+"\nDADOS: "+sanitizeWebText(s.content||s.snippet||"").slice(0,7000)).join("\n\n");
 return {sources:ranked,analysis,conflicts,followups,sourceText,queries:buildQueries(question)};
}
