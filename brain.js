const STOP=new Set(["a","o","e","de","do","da","dos","das","em","no","na","nos","nas","um","uma","uns","umas","que","para","por","com","sem","sobre","como","qual","quais","quando","onde","quem","é","ser","ao","aos","às","as","os","se","ou","mais","menos","muito","muita","muitos","muitas","me","te","eu","voce","você","isso","isto","ele","ela","eles","elas","isso","esse","essa","esses","essas"]);
export function normalize(s){return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();}
export function tokenize(s){return normalize(s).match(/[a-z0-9]+/g)||[];}
function vector(s){const m=new Map();for(const w of tokenize(s)){if(STOP.has(w)||w.length<2)continue;m.set(w,(m.get(w)||0)+1)}return m;}
function similarity(a,b){const A=vector(a),B=vector(b);let dot=0,na=0,nb=0;for(const [w,x] of A){na+=x*x;dot+=x*(B.get(w)||0)}for(const x of B.values())nb+=x*x;return na&&nb?dot/Math.sqrt(na*nb):0;}
function classify(q){
 const n=normalize(q);
 if(/^(oi|ola|olá|bom dia|boa tarde|boa noite|hey|e ai|e aí)\b/.test(n))return"greeting";
 if(/\b(aprenda|aprende|memorize|lembre|guarde|ensine|ensinar|aprendi|corrija|correção)\b/.test(n))return"learning";
 if(/\b(calcul|soma|subtra|multiplic|divis|porcent|media|mediana|estatistica|equacao|raiz|probabilidade|area|perimetro)\b/.test(n))return"math";
 if(/\b(pesquis|internet|fonte|fontes|noticia|atual|hoje|agora|preco|compare|comparar|quem é|quem e)\b/.test(n))return"research";
 if(/\b(lembra|lembrar|memoria|memória|meu|minha|sobre mim|o que voce sabe|o que você sabe)\b/.test(n))return"memory";
 if(/\b(o que|oque|qual|quem|quando|onde|por que|porque|como)\b/.test(n))return"question";
 return"conversation";
}
function extractFact(q){
 let m=q.match(/^\s*(?:aprenda|memorize|lembre|guarde|aprenda que)\s*[:,-]?\s*(.+?)\s+(?:é|e|=)\s+(.+)$/i);
 if(m)return{key:normalize(m[1]).trim(),value:m[2].trim(),source:"explicit"};
 m=q.match(/^\s*(?:meu|minha)\s+(.+?)\s+(?:é|e)\s+(.+)$/i);
 if(m)return{key:normalize(m[1]).trim(),value:m[2].trim(),source:"explicit"};
 return null;
}
function memoryText(memory){return Object.entries(memory.facts||{}).slice(-50).map(([k,v])=>k+": "+v).join("\n");}
export function decide(question,memory){
 const kind=classify(question),fact=extractFact(question);let best=null,bestScore=0;
 for(const item of memory?.examples||[]){const s=similarity(question,item.input);const quality=(item.score||0)*.025;const value=s+quality;if(value>bestScore){bestScore=value;best=item;}}
 return{kind,fact,bestExample:best,bestScore,memoryContext:memoryText(memory)};
}
export function learnFromExchange(memory,input,answer,feedback=0){
 memory.examples=Array.isArray(memory.examples)?memory.examples:[];memory.facts=memory.facts||{};memory.associations=memory.associations||{};memory.stats=memory.stats||{seen:0,positive:0,negative:0};
 memory.stats.seen++;
 const fact=extractFact(input);if(fact)memory.facts[fact.key]=fact.value;
 const words=tokenize(input).filter(w=>!STOP.has(w)&&w.length>2);
 for(const w of words)memory.associations[w]=(memory.associations[w]||0)+1;
 const existing=memory.examples.find(x=>normalize(x.input)===normalize(input));
 if(existing){existing.answer=answer;existing.hits=(existing.hits||0)+1;existing.score=Math.max(-10,Math.min(10,(existing.score||0)+feedback));}
 else memory.examples.push({input,answer,score:feedback,hits:1,createdAt:new Date().toISOString()});
 if(feedback>0)memory.stats.positive+=feedback;if(feedback<0)memory.stats.negative+=Math.abs(feedback);
 if(memory.examples.length>2000)memory.examples.sort((a,b)=>(b.score+b.hits*.2)-(a.score+a.hits*.2)).splice(2000);
 return memory;
}
export function applyFeedback(memory,input,score){
 const e=memory.examples.find(x=>normalize(x.input)===normalize(input));
 if(!e)return false;
 e.score=Math.max(-10,Math.min(10,(e.score||0)+score));e.feedback=(e.feedback||0)+score;
 memory.stats=memory.stats||{seen:0,positive:0,negative:0};if(score>0)memory.stats.positive++;else memory.stats.negative++;
 return true;
}
export function buildLocalAnswer(question,memory){
 const d=decide(question,memory);
 if(d.kind==="greeting")return"Olá. Eu sou o Isaac. Estou funcionando com meu próprio núcleo, memória, ferramentas e aprendizagem local.";
 if(d.kind==="learning"&&d.fact)return"Aprendi e guardei: "+d.fact.key+" = "+d.fact.value+".";
 if(d.kind==="memory"&&d.memoryContext)return"Minha memória local contém:\n"+d.memoryContext;
 if(d.bestExample&&d.bestScore>=0.86)return d.bestExample.answer;
 if(d.kind==="learning")return"Posso aprender fatos e exemplos. Exemplo: “aprenda que meu projeto se chama Isaac”.";
 return null;
}
export {classify,similarity};