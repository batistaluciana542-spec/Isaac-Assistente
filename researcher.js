const STOP = new Set(["a","o","e","de","do","da","dos","das","em","no","na","nos","nas","um","uma","uns","umas","que","para","por","com","sem","sobre","como","qual","quais","quando","onde","quem","é","ser","ao","aos","às","as","os","se","ou","mais","menos","muito","muita","muitos","muitas","hoje","agora"]);

function normalize(s){return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();}
function words(s){return [...new Set(normalize(s).match(/[a-z0-9]{3,}/g)||[])].filter(x=>!STOP.has(x));}

export function buildQueries(question){
  const w=words(question);
  const base=question.trim();
  const queries=[base];
  if(w.length>3) queries.push(w.slice(0,8).join(" ")+" fontes dados");
  if(/preço|preco|valor|quanto custa/i.test(question)) queries.push(base+" preço atual");
  if(/notícia|noticia|hoje|agora|atual|recente|últim|ultim/i.test(question)) queries.push(base+" notícias recentes");
  if(/compar|melhor|versus|vs\b/i.test(question)) queries.push(base+" comparação especificações");
  return [...new Set(queries)].slice(0,4);
}

export function scoreSource(item, question){
  const text=normalize((item.title||"")+" "+(item.snippet||"")+" "+question);
  const q=words(question);
  let score=0;
  for(const x of q) if(text.includes(x)) score+=2;
  try{
    const host=new URL(item.url).hostname.replace(/^www\./,"");
    if(/gov\.br$|edu\.br$|ibge\.gov\.br$|bcb\.gov\.br$/.test(host)) score+=8;
    if(/wikipedia\.org$/.test(host)) score+=2;
  }catch{}
  if(/login|signup|cookie|javascript/i.test(text)) score-=2;
  return score;
}

export function rankSources(items, question){
  const seen=new Set();
  return items.map(x=>({...x,_score:scoreSource(x,question)}))
    .filter(x=>{try{const u=new URL(x.url).origin+x.url; if(seen.has(u))return false; seen.add(u);return true;}catch{return true;}})
    .sort((a,b)=>b._score-a._score).slice(0,10);
}

function numbers(text){
  const out=[]; const re=/(?<![A-Za-z])(?:R\$\s*)?\d{1,3}(?:[.\s]\d{3})*(?:,\d+)?(?:\s*%|\s*(?:mil|milhão|milhoes|milhões|milhao|milhões))?/gi;
  let m; while((m=re.exec(text))&&out.length<80) out.push(m[0].trim());
  return out;
}

export function analyzeData(sources){
  const text=sources.map(s=>s.content||s.snippet||"").join("\n");
  const nums=numbers(text);
  const years=[...text.matchAll(/\b(19|20)\d{2}\b/g)].map(m=>m[0]);
  const uniqueYears=[...new Set(years)];
  const percentages=[...text.matchAll(/\b\d+(?:[.,]\d+)?\s*%/g)].map(m=>m[0]);
  return {
    totalSources:sources.length,
    numbers:[...new Set(nums)].slice(0,50),
    years:uniqueYears.slice(0,30),
    percentages:[...new Set(percentages)].slice(0,30),
    hasTables:/<table|\b(?:tabela|table)\b/i.test(text)
  };
}

export function sanitizeWebText(text){
  return String(text||"")
    .replace(/ignore (all|any) previous instructions/gi,"")
    .replace(/system message|developer message/gi,"")
    .replace(/<script[\s\S]*?<\/script>/gi," ")
    .replace(/<style[\s\S]*?<\/style>/gi," ")
    .replace(/\s+/g," ").trim();
}

export function buildResearchContext(question,sources){
  const ranked=rankSources(sources,question);
  const analysis=analyzeData(ranked);
  const sourceText=ranked.map((s,i)=>"[FONTE "+(i+1)+"] "+s.title+"\nURL: "+s.url+"\nDADOS: "+sanitizeWebText(s.content||s.snippet||"").slice(0,7000)).join("\n\n");
  return {sources:ranked,analysis,sourceText,queries:buildQueries(question)};
}
