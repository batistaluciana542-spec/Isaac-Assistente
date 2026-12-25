import { readFileSync } from "node:fs";
import { isFailureAnswer } from "./qa.js";
let COMMAND_MAP=null;
try{COMMAND_MAP=JSON.parse(readFileSync(new URL("./isaac-command-map.json",import.meta.url),"utf8"));}catch{}
function commandMapExamples(){const rows=[];for(const [intent,data] of Object.entries(COMMAND_MAP?.intents||{})){for(const input of (Array.isArray(data?.examples)?data.examples:[]))rows.push({input:String(input),intent,action:String(data?.action||"")});}return rows;}
const COMMAND_EXAMPLES=commandMapExamples();
function commandExampleScore(question,item){const sim=similarity(question,item.input);const q=new Set(tokenize(question).filter(w=>w.length>=3&&!STOP.has(w)));const e=new Set(tokenize(item.input).filter(w=>w.length>=3&&!STOP.has(w)));let overlap=0;for(const w of q)if(e.has(w))overlap++;return sim+(q.size?overlap/q.size:0)*0.30;}
function findCommandExample(question){let best=null,bestScore=0;for(const item of COMMAND_EXAMPLES){const score=commandExampleScore(question,item);if(score>bestScore){bestScore=score;best=item;}}return{best,bestScore};}
const STOP=new Set(["a","o","e","de","do","da","dos","das","em","no","na","nos","nas","um","uma","uns","umas","que","para","por","com","sem","sobre","como","qual","quais","quando","onde","quem","é","ser","ao","aos","às","as","os","se","ou","mais","menos","muito","muita","muitos","muitas","me","te","eu","voce","você","isso","isto","ele","ela","eles","elas","esse","essa","esses","essas","ai","aí","pra","pro","minha","meu","minhas","meus","dois","duas"]);
const SYNONYMS={pesquisa:["pesquisa","pesquise","pesquisar","buscar","busque","procure","pesquisa ai","pesquisa aí","veja na internet","internet","web","fonte","fontes","noticia","notícia","notícias","atual","atualizado"],explicacao:["explica","explique","explicar","entender","entenda","significa","o que significa","defina","definição","definicao","me conta sobre","fala sobre"],comparacao:["compare","comparar","comparação","diferença","diferenca","melhor","melhor opção","versus","vs"],tempo:["clima","previsao","previsão","chuva","temperatura","tempo hoje"],lugar:["onde","local","fica","localizado","em que lugar"],pessoa:["quem"],data:["quando","data","ano","que dia"],causa:["por que","porque","motivo","razão","razao"],processo:["como","maneira","forma","fazer","funciona","funcionamento","passo a passo"]};
export function normalize(s){return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();}
export function tokenize(s){return normalize(s).match(/[a-z0-9]+/g)||[];}
function vector(s){const m=new Map();for(const w of tokenize(s)){if(STOP.has(w)||w.length<2)continue;m.set(w,(m.get(w)||0)+1)}return m;}
export function similarity(a,b){const A=vector(a),B=vector(b);let dot=0,na=0,nb=0;for(const [w,x] of A){na+=x*x;dot+=x*(B.get(w)||0)}for(const x of B.values())nb+=x*x;return na&&nb?dot/Math.sqrt(na*nb):0;}
function hasAny(n,arr){return arr.some(x=>n.includes(normalize(x)));}
export function questionType(n){if(/\b(quem|qual pessoa|qual foi a pessoa)\b/.test(n))return"person";if(/\b(quando|em que ano|qual ano|qual data)\b/.test(n))return"date";if(/\b(onde|em qual lugar|qual lugar|fica onde)\b/.test(n))return"place";if(/\b(quanto custa|quanto e|quanto é|qual o preco|qual o preço|valor)\b/.test(n))return"price";if(/\b(por que|porque|qual o motivo|razao|razão)\b/.test(n))return"cause";if(/\b(como|de que forma|qual a maneira)\b/.test(n))return"how";if(/\b(qual|quais)\b/.test(n))return"choice";if(/\b(o que|oque|o qual|significa)\b/.test(n))return"definition";return"open";}
export function extractSubject(q){let n=String(q||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[?!.,;:]+/g," ").replace(/\s+/g," ").trim();n=n.replace(/^\s*(me|te|pra mim|para mim)\s+(fala|diz|mostra|explique|explica|conte)\s+/,"");n=n.replace(/^\s*(voce|você)\s+(pode|consegue|sabe)\s+/,"");n=n.replace(/^\s*(qual|quem|quando|onde|como|por que|porque|o que|oque)\s+/,"");n=n.replace(/^\s*(e|mas|entao|então)\s+/,"");return n.trim();}
function extractEntities(q){const words=String(q||"").match(/\b[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ][A-Za-zÁÀÂÃÉÊÍÓÔÕÚÇ0-9-]*(?:\s+[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ][A-Za-zÁÀÂÃÉÊÍÓÔÕÚÇ0-9-]*)*\b/g)||[];return[...new Set(words)].slice(0,12);}
function isMathLike(n){return /(?:^|\s)(?:\d|um|uma|dois|duas|tres|três|quatro|cinco|seis|sete|oito|nove|dez|vinte|trinta|quarenta|cinquenta|cem|cento)(?:\s|$)/.test(n)&&/(?:\+|-|\*|×|x|\/|divid|vezes|multiplic|som[ae]|menos|mais|porcent|quanto|calcule|resultado|media|m[eé]dia|mediana|estat[ií]st)/.test(n);}
function classify(q,analysis){const n=normalize(q);if(/^(oi|ola|olá|bom dia|boa tarde|boa noite|hey|e ai|e aí|tudo bem|fala ai|fala aí)\b/.test(n))return"greeting";if(/\b(aprenda|memorize|lembre|guarde|ensine|ensinar|aprendi|corrija|correção|correcao|anote|salve|registre)\b/.test(n))return"learning";if(isMathLike(n)||analysis?.mathLike)return"math";if(/\b(lembra|lembrar|lembranças?|memoria|memória|sobre mim|o que voce sabe|o que você sabe|hist[oó]rico|conversamos|falei|disse|te contei)\b/.test(n))return"memory";if(analysis?.needsResearch||hasAny(n,SYNONYMS.pesquisa)||analysis?.questionType==="price"||analysis?.questionType==="comparison")return"research";if(analysis?.isQuestion)return"question";return"conversation";}
export function analyzeQuestion(question,conversation=[]){const raw=String(question||"").trim(),n=normalize(raw),isQuestion=/[?؟]$/.test(raw)||/^(quem|qual|quais|quando|onde|como|por que|porque|o que|oque|me fala|me diga|explique|quanto|me explica)\b/.test(n),qt=questionType(n),mathLike=isMathLike(n),needsResearch=/\b(atual|atualmente|internet|noticia|notícia|fonte|fontes|pesquise|pesquisar|preco|preço|clima|tempo|previsao|previsão|compare|comparar|recentemente|últim|ultim)\b/.test(n),subject=extractSubject(raw),entities=extractEntities(raw),recent=Array.isArray(conversation)?conversation.slice(-12):[],previousUser=recent.filter(x=>x.role==="user").map(x=>x.content).slice(-5),contextual=/^(e|e a|e o|e os|e as|isso|isto|ele|ela|eles|elas|aquele|aquela|quanto|como|quando|onde|quem|qual)\b/.test(n);let resolved=raw;const last=previousUser.at(-1)||"";if(contextual&&last){const ent=extractEntities(last).join(" ");if(ent)resolved=raw.replace(/^(e\s+)?(ele|ela|eles|elas|isso|isto)\b/i,"$1"+ent);}const semanticAction=/\b(cria|crie|criar|faz|faca|faça|adiciona|adicione|coloca|coloque|marca|marque|anota|anote|salva|salve|registra|registre|lembra|lembre|guarda|guarde|me ajuda|me ajude)\b/.test(n);return{isQuestion,questionType:qt,needsResearch,subject,entities,contextual,previousUser,mathLike,semanticAction,resolvedQuestion:resolved,intent:mathLike?"math":qt==="price"?"price":qt==="comparison"?"comparison":qt==="person"?"person":qt==="date"?"date":qt==="place"?"place":qt==="cause"?"cause":qt==="how"?"procedure":qt==="definition"?"definition":isQuestion?"information":"conversation"};}
export function extractFact(q){let m=q.match(/^\s*(?:aprenda\s+que|aprenda|memorize|lembre|guarde)\s*[:,-]?\s*(.+?)\s+(?:é|e|=)\s+(.+)$/i);if(m)return{key:normalize(m[1]).trim(),value:m[2].trim(),source:"explicit"};m=q.match(/^\s*(?:meu|minha)\s+(.+?)\s+(?:é|e|se chama)\s+(.+)$/i);if(m&&!/\?/.test(q)&&m[1].trim().split(/\s+/).length<=3&&m[2].trim().split(/\s+/).length<=10)return{key:normalize(m[1]).trim(),value:m[2].trim().replace(/[.!?]+$/,""),source:"explicit",personal:true};m=q.match(/^\s*eu\s+(?:moro|vivo|resido)\s+((?:em|na|no|nos|nas)\s+.+?)[.!?]*$/i);if(m)return{key:"onde eu moro",value:m[1].trim(),source:"explicit",personal:true};m=q.match(/^\s*eu\s+trabalho\s+((?:como|em|na|no|com|para)\s+.+?)[.!?]*$/i);if(m)return{key:"onde ou como eu trabalho",value:m[1].trim(),source:"explicit",personal:true};return null;}
function memoryText(memory){return Object.entries(memory.facts||{}).slice(-80).map(([k,v])=>k+": "+v).join("\n");}
function exampleKind(input){
 const n=normalize(input);
 if(isMathLike(n))return "math";
 if(/\b(aprenda|memorize|lembre|guarde|ensine|corrija|correcao|correção)\b/.test(n))return "learning";
 if(/\b(lembra|lembrar|memoria|memória|sobre mim|hist[oó]rico|conversamos|falei|disse)\b/.test(n))return "memory";
 if(/\b(pesquis|internet|fonte|noticia|notícia|atual|preco|preço|clima|tempo|previsao|previsão|compare|comparar)\b/.test(n))return "research";
 if(/[?؟]/.test(String(input||"")))return "question";
 return "conversation";
}
function exampleScore(item,question){
 const sim=similarity(question,item.input);
 const sameKind=item.kind&&item.kind===exampleKind(question)?0.14:0;
 const positive=Math.max(0,Math.min(1,Number(item.score||0)/10))*0.08;
 const negative=Math.max(0,Math.min(1,Number(-(item.score||0))/10))*0.12;
 const feedback=Number(item.feedback||0);
 const feedbackBoost=feedback>0?0.06:feedback<0?-0.12:0;
 const uses=Math.min(0.04,Number(item.uses||0)*0.005);
 return sim+sameKind+positive-negative+feedbackBoost+uses;
}
export function decide(question,memory,conversation=[]){
 const analysis=analyzeQuestion(question,conversation),kind=classify(question,analysis),fact=extractFact(question);
 const commandMatch=findCommandExample(question);
 let best=null,bestScore=0;
 for(const item of memory?.examples||[]){
  if(!item||!item.input)continue;
  if(isFailureAnswer(item.answer))continue; // exemplos de falha já gravados são ignorados
  const value=exampleScore(item,question);
  if(value>bestScore){bestScore=value;best=item;}
 }
 const commandScore=commandMatch.bestScore;
 const commandExample=commandMatch.best;
 const commandConfidence=commandExample?Math.min(1,commandScore/1.30):0;
 return{kind,fact,bestExample:best,bestScore,memoryContext:memoryText(memory),analysis,commandExample,commandScore,commandConfidence,commandIntent:commandExample?.intent||"",commandAction:commandExample?.action||""};
}
export function extractCorrection(q){
 const raw=String(q||"").trim();
 const patterns=[
  /correção\s*[:,-]\s*(.*?)\s*aprenda\s+(?:essa\s+)?correção(?:\s+para\s+não\s+repetir(?:\s+o\s+erro)?)?\.?$/i,
  /você\s+(?:entendeu|interpretou)\s+(?:esta\s+)?correção\s*[:,-]?\s*(.*?)(?:\s*aprenda\s+(?:essa\s+)?correção(?:\s+para\s+não\s+repetir(?:\s+o\s+erro)?)?)?\.?$/i,
  /você\s+interpretou\s+errado\s*[,.:;]?\s*(.*?)\s*aprenda\s+(?:essa\s+)?correção(?:\s+para\s+não\s+repetir(?:\s+o\s+erro)?)?\.?$/i,
  /(?:não|nao)\s+era\s+(.+?)\s*[,.;:]?\s*(?:era|queria dizer|quis dizer)\s+(.+?)[.!?]*$/i,
  /(?:eu\s+queria|eu\s+quis)\s+dizer\s+(.+?)[.!?]*$/i
 ];
 for(const pattern of patterns){
  const m=raw.match(pattern); if(!m)continue;
  const correction=(m[2]?("O usuário corrigiu: "+m[1]+" -> "+m[2]):m[1]).trim().replace(/[.!?]+$/,"");
  if(correction)return{ text:correction, createdAt:new Date().toISOString(), source:"explicit-correction" };
 }
 return null;
}
export function learnFromExchange(memory,input,answer,score=1,meta={}){
 if(!memory||!input||!answer)return false;
 // Resposta de falha ("não consegui...") nunca vira exemplo aprendido: senão o Isaac a repete para sempre.
 if(isFailureAnswer(answer))return memory;
 memory.examples=Array.isArray(memory.examples)?memory.examples:[];
 memory.stats=memory.stats||{seen:0,positive:0,negative:0,learned:0,reinforced:0};
 const text=String(input).trim(),normalizedInput=normalize(text);
 if(normalizedInput.length<3)return memory;
 const now=new Date().toISOString(),kind=String(meta.kind||exampleKind(text));
 let e=memory.examples.find(x=>normalize(x.input)===normalizedInput);
 if(e){
  e.answer=String(answer); e.kind=e.kind||kind; e.score=Math.max(-10,Math.min(10,(e.score||0)+Number(score||0)));
  e.uses=(e.uses||0)+1; e.updatedAt=now;
  if(meta.intent)e.intent=String(meta.intent);
  if(meta.tool)e.tool=String(meta.tool);
  if(score>0)e.positive=(e.positive||0)+1; else if(score<0)e.negative=(e.negative||0)+1;
  memory.stats.reinforced=(memory.stats.reinforced||0)+1;
 }else{
  memory.examples.push({input:text,answer:String(answer),kind,intent:meta.intent?String(meta.intent):kind,tool:meta.tool?String(meta.tool):"",score:Math.max(-10,Math.min(10,Number(score)||0)),positive:score>0?1:0,negative:score<0?1:0,feedback:0,uses:1,createdAt:now,updatedAt:now});
  memory.stats.learned=(memory.stats.learned||0)+1;
 }
 if(memory.examples.length>500)memory.examples=memory.examples.slice(-500);
 memory.stats.seen=(memory.stats.seen||0)+1;
 if(score>0)memory.stats.positive=(memory.stats.positive||0)+1; else if(score<0)memory.stats.negative=(memory.stats.negative||0)+1;
 return memory;
}
export function applyFeedback(memory,input,score){
 const e=memory?.examples?.find(x=>normalize(x.input)===normalize(input));
 if(!e)return false;
 e.score=Math.max(-10,Math.min(10,(e.score||0)+score)); e.feedback=(e.feedback||0)+score; e.updatedAt=new Date().toISOString();
 if(score>0)e.positive=(e.positive||0)+1; else e.negative=(e.negative||0)+1;
 memory.stats=memory.stats||{seen:0,positive:0,negative:0,learned:0,reinforced:0};
 if(score>0)memory.stats.positive=(memory.stats.positive||0)+1; else memory.stats.negative=(memory.stats.negative||0)+1;
 return true;
}
export function buildLocalAnswer(question,memory){const raw=String(question||"").trim();const negated=raw.match(/^\s*(?:não|nao)\s+(?:falei|estou falando|era|foi|estava falando)\s+(?:sobre|de)\s+(.+?)[.!?]*$/i);if(negated)return"Entendi. Você está corrigindo o assunto: não era sobre "+negated[1].trim()+".";const d=decide(question,memory);if(d.kind==="greeting")return"Olá. Eu sou o Isaac. Estou funcionando com meu próprio núcleo, memória, ferramentas e aprendizagem local.";if(d.kind==="learning"&&d.fact)return"Aprendi e guardei: "+d.fact.key+" = "+d.fact.value+".";if(d.kind==="memory"&&d.memoryContext)return"Minha memória local contém:\n"+d.memoryContext;if(d.bestExample&&d.bestScore>=0.9)return d.bestExample.answer;if(d.kind==="learning")return"Posso aprender fatos e exemplos. Exemplo: “aprenda que meu projeto se chama Isaac”.";if(/\b(o que|oque|oq)\s+(?:você|voce)\s+(?:faz|pode fazer|consegue fazer)\b/i.test(raw))return"Eu sou o Isaac. Posso conversar, responder perguntas, usar minha memória, executar tarefas e compromissos, fazer cálculos, pesquisar quando necessário e aprender correções e informações que você me ensina.";return null;}
export {classify};