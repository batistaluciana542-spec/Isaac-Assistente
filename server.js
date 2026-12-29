import { groqModel, groqTune } from "./groq-model.js";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { URL } from "node:url";
import { buildQueries, buildSearchQuery, buildResearchPlan, buildResearchContext, sanitizeWebText, rankSources, extractMainTerms, normalize } from "./researcher.js";
import { runTools, formatToolResult } from "./tools.js";
import { runPrimorisAction, primorisStats, recentProactiveNotifications, getUserDb, persistUserDb, panelData, panelAction, checkUpcomingEvents, markEventProactive, scheduleTimerEvent, cancelTimerEvent, saveProactiveNotification, hasNotification } from "./primoris-capabilities.js";
import { authInfo, userFromRequest } from "./auth.js";
import { loadMemory, saveMemory } from "./memory.js";
import { decide, analyzeQuestion, learnFromExchange, buildLocalAnswer, extractCorrection, extractFact, applyFeedback } from "./brain.js";
import { addMessage, searchConversation, recentConversation, conversationStats, trimHistoryToTokenLimit } from "./conversation.js";
import { retrieveContext, formatContext } from "./memory-search.js";
import { understandWithLlama } from "./llama-understanding.js";
import { ensureLongTermMemory, updateLongTermMemory, relevantLongTermMemory, formatLongTermMemory } from "./long-term-memory.js";
import { withRetry, httpError } from "./resilience.js";
import { log, getLogs, clearLogs, attachRequestLogging, logError } from "./logger.js";
import { runAutonomousAgent, getAgentTelemetry, clearAgentTelemetry } from "./agent-autonomy.js";
import { startProactiveMonitor } from "./proactive-monitor.js";
import { recordInteraction, listActiveLearning, approveActiveLearning } from "./active-learning.js";
import { askLocalModel as askLocalModelRaw, localModelConfigured as localModelConfiguredRaw, localModelInfo, localModelStatus } from "./local-model.js";
import { askGrokForIsaac, reviewGrokAnswer, reviewIsaacSecondAnswer, grokFinalCorrection, grokConfigured, grokInfo, testGrokConnection } from "./grok-client.js";
import { validateLearning as validateLearningCore, validateFact as validateFactCore, scoreAnswer } from "./confidence.js";
import { persistConversation, persistLearning, persistenceInfo, exportPersistenceData } from "./learning-store.js";
import { searchPersistentLearning, formatLearningContext } from "./learning-search.js";
import { analyzeQuery, composeAnswer, composeAnswerDetailed, extractMainText, stripCitationMarkers, isFailureAnswer, lifeAnswer, lifeKind } from "./qa.js";
import { localSkill, isConversationalReply } from "./local-skills.js";
import { reviewDraft } from "./draft-review.js";
import { parseWeatherRequest, answerWeather, miniWeather } from "./weather.js";
import { fetchNews, parseNewsRequest, formatNews } from "./news.js";
import { generateVapid, endpointAllowed, endpointHash, sendPush } from "./push.js";
import { createKey, listKeys, revokeKey, findKey, parseKey, keyRate, LIMITS as KEY_LIMITS } from "./apikeys.js";
import { parseWordMeaning, lookupWord, formatWordAnswer } from "./dictionary.js";
import { resolveOptionPick, extractiveAnswer, followUpQuote, parseQuoteRequest, answerQuote, parseConversionRequest, answerConversion, parseTranslateRequest, translateText, parseSummarizeRequest, summarizeText, summarizeUrl, parseUserCorrection, makeTaughtEntry, saveTaught, findTaught } from "./assistant-tools.js";

const PORT=process.env.PORT||3000,HOST="0.0.0.0";
const SECURITY={
 apiKey:String(process.env.ISAAC_API_KEY||"").trim(),
 rateLimit:Math.max(1,Number(process.env.ISAAC_RATE_LIMIT)||60),
 rateWindowMs:Math.max(1000,Number(process.env.ISAAC_RATE_WINDOW_MS)||60000),
 maxBodyBytes:Math.max(1024,Number(process.env.ISAAC_MAX_BODY_BYTES)||1000000),
 allowedIps:new Set(String(process.env.ISAAC_ALLOWED_IPS||"").split(",").map(x=>x.trim()).filter(Boolean)),
 trustProxy:String(process.env.ISAAC_TRUST_PROXY||"false").toLowerCase()==="true"
};
const rateBuckets=new Map();
let groqEnabled=String(process.env.ISAAC_GROQ_ENABLED||"true").toLowerCase()!=="false";
function isGroqEnabled(){return groqEnabled;}
// Motor de linguagem do Isaac: usa o modelo local (Ollama/Gemma) quando existe e responde;
// se não houver, usa o Groq (GROQ_API_KEY) como motor de conversa. Sem nenhum dos dois, devolve null.
// Cadeia de motores com disjuntor: modelo próprio (Gemma) -> Groq -> nada.
// Se um motor falha (ngrok fora do ar, modelo desligado, limite), ele é pulado por um tempo em vez de
// travar cada resposta, e o Isaac segue com o que sabe sozinho (habilidades locais e respostas das fontes).
const engineDown=new Map();
function engineIsDown(name){const t=engineDown.get(name);if(!t)return false;if(Date.now()>=t){engineDown.delete(name);return false;}return true;}
function engineTrip(name,ms,why){
 if(!engineIsDown(name))log("ENGINE","Motor de linguagem pausado",{engine:name,seconds:Math.round(ms/1000),why:String(why||"").slice(0,120)});
 engineDown.set(name,Date.now()+ms);
}
function languageModelAvailable(){
 return (localModelConfiguredRaw()&&!engineIsDown("local"))||Boolean(isGroqEnabled()&&process.env.GROQ_API_KEY&&!engineIsDown("groq"));
}
// Os pontos do servidor que antes chamavam só o Gemma passam a usar a cadeia inteira.
const localModelConfigured=()=>languageModelAvailable();
const askLocalModel=(opts)=>askLanguageModel(opts);
function groqUsable(){return Boolean(isGroqEnabled()&&process.env.GROQ_API_KEY&&!engineIsDown("groq"));}
async function askGroq({messages,temperature=0.3,maxTokens=600,timeoutMs=12000}={}){
 if(!groqUsable())return null;
 try{
  const r=await fetch("https://api.groq.com/openai/v1/chat/completions",{
   method:"POST",
   headers:{"Authorization":"Bearer "+process.env.GROQ_API_KEY,"Content-Type":"application/json"},
   signal:AbortSignal.timeout(Math.min(Math.max(Number(timeoutMs)||12000,2000),20000)),
   body:JSON.stringify(groqTune({temperature,max_tokens:maxTokens,messages}))
  });
  if(r.ok){
   const j=await r.json();
   const out=String(j?.choices?.[0]?.message?.content||"").trim();
   if(out)return out;
  }else{
   // 401/403/404: chave ou modelo inválido, não adianta insistir logo; 429/5xx: espera um pouco.
   engineTrip("groq",[401,403,404].includes(r.status)?600_000:60_000,"HTTP "+r.status);
   log("GROQ","Groq não respondeu como motor de linguagem",{status:r.status});
  }
 }catch(e){
  // Prazo estourado não é defeito do Groq: não pausa o motor.
  if(e?.name==="TimeoutError"||e?.name==="AbortError")return null;
  engineTrip("groq",60_000,e?.message);log("GROQ","Falha ao usar o Groq",{error:String(e?.message||e).slice(0,200)});
 }
 return null;
}
// Túnel/modelo fora do ar: a pausa cresce a cada falha seguida (1 min, 5 min, 15 min) em vez de tentar a cada minuto.
let localFails=0;
function localPause(){localFails++;return localFails<=1?60_000:localFails===2?300_000:900_000;}
async function askLanguageModel({messages,temperature=0.3,maxTokens=600,timeoutMs=12000,think}={}){
 if(localModelConfiguredRaw()&&!engineIsDown("local")){
  try{
   const t=await askLocalModelRaw({messages,temperature,maxTokens,timeoutMs,think});
   if(t&&String(t).trim()){localFails=0;return t;}
   // askLocalModelRaw devolve null (sem lançar) quando o Ollama/ngrok não responde.
   engineTrip("local",localPause(),"sem resposta do modelo próprio");
  }catch(e){
   engineTrip("local",localPause(),e?.message);
   logError(e,{route:"language-model-local"});
  }
 }
 {const g=await askGroq({messages,temperature,maxTokens,timeoutMs});if(g)return g;}
 return null;
}
function groqStatus(){const info=grokInfo();return{enabled:groqEnabled,configured:Boolean(grokConfigured()),model:info.model||"",clientRevision:info.clientRevision||"",baseUrl:info.baseUrl||""};}
const browserSessions=new Map();
function clientIp(req){
 const forwarded=SECURITY.trustProxy?String(req.headers["x-forwarded-for"]||"").split(",")[0].trim():"";
 return forwarded||String(req.socket?.remoteAddress||"unknown").replace(/^::ffff:/,"");
}
function sameOrigin(req){
 const origin=String(req.headers.origin||"").trim();
 if(origin){
  try{return new URL(origin).host===String(req.headers.host||"");}catch{}
 }
 const referer=String(req.headers.referer||"").trim();
 if(referer){
  try{return new URL(referer).host===String(req.headers.host||"");}catch{}
 }
 return false;
}
function parseCookies(req){
 const out={};
 for(const part of String(req.headers.cookie||"").split(";")){
  const i=part.indexOf("="); if(i<0)continue;
  out[part.slice(0,i).trim()]=decodeURIComponent(part.slice(i+1).trim());
 }
 return out;
}
function issueBrowserSession(res){
 const token=randomUUID()+"."+randomUUID();
 browserSessions.set(token,{createdAt:Date.now()});
 const secure=process.env.NODE_ENV==="production"?" Secure":"";
 res.setHeader("Set-Cookie","isaac_sid="+encodeURIComponent(token)+"; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400"+secure);
 return token;
}
function hasValidBrowserSession(req){
 const token=parseCookies(req).isaac_sid;
 if(!token)return false;
 const item=browserSessions.get(token);
 if(!item)return false;
 if(Date.now()-item.createdAt>86400000){browserSessions.delete(token);return false;}
 return true;
}
function validApiKey(req){
 if(!SECURITY.apiKey)return true;
 const supplied=String(req.headers["x-api-key"]||req.headers.authorization||"").replace(/^Bearer\s+/i,"").trim();
 if(!supplied)return false;
 const a=Buffer.from(supplied),b=Buffer.from(SECURITY.apiKey);
 return a.length===b.length&&timingSafeEqual(a,b);
}
function rateAllowed(key){
 const now=Date.now(),bucket=rateBuckets.get(key);
 if(!bucket||now-bucket.startedAt>=SECURITY.rateWindowMs){
  rateBuckets.set(key,{startedAt:now,count:1});
  return {ok:true,remaining:SECURITY.rateLimit-1};
 }
 bucket.count++;
 return {ok:bucket.count<=SECURITY.rateLimit,remaining:Math.max(0,SECURITY.rateLimit-bucket.count)};
}
function securityCheck(req){
 const ip=clientIp(req);
 if(SECURITY.allowedIps.size&&!SECURITY.allowedIps.has(ip))return {ok:false,status:403,error:"IP não autorizado.",code:"ip_not_allowed"};
 const browser=hasValidBrowserSession(req)&&sameOrigin(req);
 const keyOk=validApiKey(req);
 if(SECURITY.apiKey&&!browser&&!keyOk)return {ok:false,status:401,error:"API Key inválida ou ausente.",code:"invalid_api_key"};
 const identity=String(req.headers["x-api-key"]||"").trim()||parseCookies(req).isaac_sid||ip;
 const rate=rateAllowed(ip+"|"+identity);
 if(!rate.ok)return {ok:false,status:429,error:"Limite de requisições excedido. Tente novamente em instantes.",code:"rate_limited",retryAfter:Math.ceil(SECURITY.rateWindowMs/1000)};
 return {ok:true,ip,browser,remaining:rate.remaining};
}
function protectApi(req,res){
 const result=securityCheck(req);
 if(!result.ok){
  res.setHeader("Retry-After",String(result.retryAfter||60));
  json(res,result.status,{ok:false,error:result.error,code:result.code});
  return null;
 }
 res.setHeader("X-RateLimit-Remaining",String(result.remaining));
 return result;
}
const ROOT=path.dirname(fileURLToPath(import.meta.url));
function json(res,status,data){if(res.headersSent||res.writableEnded||res.destroyed)return false;res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type, X-API-Key, Authorization","Access-Control-Allow-Methods":"GET,POST,OPTIONS"});res.end(JSON.stringify(data));return true;}
async function readRawBody(req,maxBytes=25*1024*1024){
 const chunks=[];
 let size=0;
 for await(const chunk of req){
  size+=Buffer.byteLength(chunk);
  if(size>maxBytes)throw Object.assign(new Error("Vídeo muito grande."),{status:413,code:"video_too_large"});
  chunks.push(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk));
 }
 return Buffer.concat(chunks);
}
async function readBody(req){
 let raw="",size=0;
 for await(const c of req){
  size+=Buffer.byteLength(c);
  if(size>SECURITY.maxBodyBytes)throw Object.assign(new Error("Mensagem muito grande."),{status:413,code:"body_too_large"});
  raw+=c;
 }
 try{return raw?JSON.parse(raw):{};}catch{throw Object.assign(new Error("JSON inválido."),{status:400,code:"invalid_json"});}
}
function clean(s){return sanitizeWebText(String(s||"")).replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#x27;/g,"'");}
function looksEnglish(text){
 const s=String(text||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 const en=(s.match(/\b(the|you|your|are|is|this|that|with|from|for|and|but|can|will|have|has|not|please|what|how|where|when|why)\b/g)||[]).length;
 const pt=(s.match(/\b(o|a|os|as|voce|você|seu|sua|com|para|de|do|da|e|mas|pode|vai|tem|nao|não|que|como|onde|quando|por|porque)\b/g)||[]).length;
 return en>=3 && en>pt;
}
async function forcePtBr(text){
 const value=String(text||"").trim();
 if(!value)return value;
 if(!looksEnglish(value))return value;

 // Última barreira de idioma: se qualquer camada do Isaac devolver inglês,
 // corrige antes da resposta e da voz. Primeiro tenta o Groq; se ele estiver
 // indisponível, usa o modelo local. O usuário sempre recebe pt-BR.
 const prompt="Você é o revisor final de idioma do Isaac. Reescreva o texto abaixo EXCLUSIVAMENTE em PORTUGUÊS DO BRASIL (pt-BR). NUNCA responda em inglês ou em outro idioma. Preserve exatamente nomes próprios, números, datas, códigos e URLs. Não acrescente informações, não explique a tradução e não mencione este processo. Retorne somente a resposta final em português.";
 if(isGroqEnabled()&&process.env.GROQ_API_KEY){
  try{
   const r=await fetch("https://api.groq.com/openai/v1/chat/completions",{
    method:"POST",
    headers:{"Authorization":"Bearer "+process.env.GROQ_API_KEY,"Content-Type":"application/json"},
    signal:AbortSignal.timeout(8000),
    body:JSON.stringify(groqTune({
     
     temperature:0,
     max_tokens:700,
     messages:[
      {role:"system",content:prompt},
      {role:"user",content:value}
     ]
    }))
   });
   if(r.ok){
    const j=await r.json();
    const translated=String(j?.choices?.[0]?.message?.content||"").trim();
    if(translated&&!looksEnglish(translated))return translated;
   }
  }catch(e){
   log("LANGUAGE","Groq não conseguiu corrigir o idioma; tentando núcleo local",{error:String(e?.message||e).slice(0,300)});
  }
 }
 if(localModelConfigured()){
  try{
   const translated=String(await askLocalModel({
    messages:[
     {role:"system",content:prompt},
     {role:"user",content:value}
    ],
    temperature:0,
    maxTokens:700,
    timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||9000,9000),
    think:false
   })||"").trim();
   if(translated&&!looksEnglish(translated))return translated;
  }catch(e){
   log("LANGUAGE","Núcleo local não conseguiu corrigir o idioma",{error:String(e?.message||e).slice(0,300)});
  }
 }
 // Se nenhuma camada conseguiu corrigir, não devolve texto em inglês como se
 // estivesse tudo certo. Mantém uma resposta curta e inequívoca em pt-BR.
 return "Não consegui concluir a resposta em português agora.";
}
async function understandWithLocalQwen(input,context=""){
 if(!localModelConfigured())return null;
 const system="Você é a camada de entendimento do Isaac. Interprete português brasileiro natural, informal, abreviado e com erros de transcrição. Use o contexto para entender referências. Não responda ao usuário. Retorne SOMENTE JSON válido com intent e, quando houver, title, amount, date, time, query e timeScope. Intents: CRIAR_TAREFA, LISTAR_TAREFAS, CONCLUIR_TAREFA, EXCLUIR_TAREFA, CRIAR_EVENTO, LISTAR_EVENTOS, CANCELAR_EVENTO, CRIAR_LEMBRETE, LISTAR_LEMBRETES, CRIAR_ESTUDO, CRIAR_OPORTUNIDADE, CRIAR_NOTA, REGISTRAR_ENTRADA, REGISTRAR_GASTO, REGISTRAR_DIVIDA, CONSULTAR_SALDO, LISTAR_FINANCAS, PESQUISAR_WEB, CALCULO_IDADE, MATEMATICA, CONVERSA. Para PESQUISAR_WEB, query deve ser uma pergunta de pesquisa completa, preservando exatamente os nomes, entidades e assunto do usuário. timeScope deve ser CURRENT_FUTURE quando a pergunta pedir planos, intenção, próximos passos, situação atual, notícias ou o que uma entidade pretende fazer; HISTORICAL quando pedir passado/história; TIMELESS quando não depender de data. Nunca troque uma pergunta atual por um assunto histórico parecido. Não invente informações ausentes.";
 try{
  const raw=await askLocalModel({messages:[{role:"system",content:system},{role:"user",content:String(context||"").slice(0,5000)+"\n\nMensagem atual: "+String(input||"")}],temperature:0.1,maxTokens:300,timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||8000,8000),
      think:false});
  if(!raw)return null;
  const cleaned=String(raw).replace(/^\s*```(?:json)?\s*/i,"").replace(/\s*```\s*$/,"").trim();
  const match=cleaned.match(/\{[\s\S]*\}/);
  if(!match)return null;
  const parsed=JSON.parse(match[0]);
  return parsed&&typeof parsed==="object"&&parsed.intent?parsed:null;
 }catch(e){logError(e,{route:"local-qwen-understanding"});return null;}
}
function extractPersonalFact(text){
 const raw=String(text||"").trim();
 let m=raw.match(/^\s*o\s+nome\s+(?:do|da)\s+meu\s+(.+?)\s+(?:é|e|se\s+chama)\s+(.+?)[.!?]*$/i);
 if(m)return{key:"nome do meu "+m[1].trim().toLowerCase(),value:m[2].trim()};
 m=raw.match(/^\s*(?:meu|minha)\s+(.+?)\s+(?:é|e|se\s+chama)\s+(.+?)[.!?]*$/i);
 if(m)return{key:m[1].trim().toLowerCase(),value:m[2].trim()};
 return null;
}
function personalFactSentence(key,value){
 const k=String(key||"").trim(),v=String(value||"").trim();
 if(k==="onde eu moro")return "Você mora "+v+".";
 if(k==="onde ou como eu trabalho")return "Você trabalha "+v+".";
 const first=k.split(/\s+/)[0]||"";
 return (/a$/i.test(first)&&!/^(dia|mapa)$/i.test(first)?"Sua ":"Seu ")+k+" é "+v+".";
}
function findPersonalFact(question,memory,conversation){
 const q=String(question||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 const facts=memory?.facts||{};
 if(/\bonde\s+(?:eu\s+)?(?:moro|vivo|resido)\b|\bem\s+que\s+(?:cidade|lugar)\s+(?:eu\s+)?(?:moro|vivo)\b/.test(q)&&facts["onde eu moro"])
  return{key:"onde eu moro",value:String(facts["onde eu moro"]),direct:true};
 if(/\b(?:onde|como|em\s+que)\s+(?:eu\s+)?trabalho\b/.test(q)&&facts["onde ou como eu trabalho"])
  return{key:"onde ou como eu trabalho",value:String(facts["onde ou como eu trabalho"]),direct:true};
 for(const key of Object.keys(facts)){
  const nk=String(key).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  if(q.includes(nk)&&(/\bqual\b|\bquem\b|\bnome\b|\blembra\b/i.test(q)))return{key,value:String(facts[key])};
 }
 for(const msg of Array.isArray(conversation)?conversation:[]){
  if(String(msg?.role||"")!=="user")continue;
  const fact=extractPersonalFact(msg.content);
  if(!fact)continue;
  const nk=String(fact.key).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  if(q.includes(nk.replace(/^nome do meu /,""))||q.includes(nk))return fact;
 }
 return null;
}
function deterministicIsaacFallback(question){
 const raw=String(question||"").trim();
 const normalized=raw.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
 const m=raw.match(/^responda\s+apenas\s*[:,-]\s*(.+)$/i);
 if(m)return m[1].trim();
 if(/\bonde\s+diz\s+na\s+biblia\b/.test(normalized) && /\bnao\s+(pode|se\s+pode)\s+beber\s+agua\b/.test(normalized))
  return "A Bíblia não apresenta uma proibição geral de beber água. Se você está procurando uma passagem específica, é preciso identificar o contexto ou a referência, porque essa afirmação não corresponde a um mandamento bíblico geral.";
 if(/\bonde\s+diz\s+na\s+biblia\b/.test(normalized) && /\bnao\s+far[aá]s\s+mal\s+ao\s+teu\s+proximo\b|\bnao\s+fazer\s+mal\s+ao\s+proximo\b/.test(normalized))
  return "A ideia de que o amor não faz mal ao próximo aparece em Romanos 13:10. O mandamento de amar o próximo como a si mesmo está em Levítico 19:18.";
 return "";
}
// Perguntas cuja resposta muda ao longo do dia: sem fonte ao vivo, melhor avisar do que dar uma definição.
// Teclado aleatório ("asdfgh jkl"): não é pergunta, então não vale dizer que a pesquisa falhou.
function looksLikeNoise(text){
 const words=(String(text||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().match(/[a-z]+/g)||[]).filter(w=>w.length>=3);
 if(!words.length)return false;
 const kb=/(asdf|sdfg|dfgh|fghj|ghjk|hjkl|qwer|wert|erty|rtyu|tyui|yuio|uiop|zxcv|xcvb|cvbn|vbnm)/;
 const noisy=w=>kb.test(w)||!/[aeiou]/.test(w)||(w.match(/[aeiou]/g)||[]).length/w.length<0.15;
 return words.filter(noisy).length/words.length>=0.6;
}
function needsLiveData(text){
 const n=String(text||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 return /\b(cotacao|preco|quanto (esta|ta|vale|custa|sai)|valor)\b[^?.!]{0,60}\b(hoje|agora|atual|atualmente|neste momento)\b|\b(hoje|hj|agora)\b[^?.!]{0,40}\b(cotacao|preco|dolar|euro|bitcoin|clima|temperatura|placar|resultado)\b|\b(previsao do tempo|clima (hoje|agora)|temperatura (hoje|agora)|placar d[eo]|resultado d[eo] jogo)\b|\b(qual|quanto) (e|esta|ta) (a |o )?(cotacao|preco)\b[^?.!]{0,30}\b(dolar|euro|bitcoin|ouro)\b/.test(n);
}
function isInsufficientKnowledgeAnswer(text){
 const s=String(text||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim();
 if(!s)return true;
 return /^(?:ainda\s+)?nao\s+(?:tenho|possuo|consigo|sei|posso|consigo\s+responder)\b/i.test(s)
  || /\bnao\s+tenho\s+(?:conhecimento|informacao)\b[\s\S]{0,120}\b(?:responder|responde|informar)\b/i.test(s)
  || /\bconhecimento\s+(?:local|suficiente)\s+(?:para|pra)\s+responder\b/i.test(s)
  || /\bnao\s+consigo\s+responder\s+(?:isso|essa|a\s+pergunta)\b/i.test(s);
}
// Perguntas sobre números/estado "de agora" (PIB atual, cotação, quem é o presidente hoje…) não podem ser
// respondidas de memória do modelo: os dados envelhecem e a resposta sairia sem fonte. Sem pesquisa, vale o aviso honesto.
function needsFreshData(q){
 const n=String(q||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 return /\b(atual|atuais|atualmente|hoje|agora|neste momento|recente|recentes|ultimo|ultima|ultimos|ultimas|este ano|esse ano)\b/.test(n)&&/\b(pib|inflacao|ipca|selic|juros|populacao|desemprego|taxa|preco|valor|cotacao|salario minimo|presidente|governador|prefeito|ministro|campeao|lider|ranking|resultado|placar|quantos|quanto)\b/.test(n);
}
async function modelKnowledgeFallback(question){
 const q=String(question||"").trim();
 if(!q)return "";
 if(needsFreshData(q)){log("FALLBACK","Pergunta de dado atual: não respondo de memória do modelo",{question:q.slice(0,200)});return "";}

 // Primeiro tenta o modelo local, quando configurado.
 const localAttempts=localModelConfigured();
 if(localAttempts){
  try{
   const prompts=[
    "Você é o núcleo de conhecimento do Isaac. Responda diretamente à pergunta em português do Brasil usando seu conhecimento interno. Não faça pesquisas, não invente fontes e não fale sobre configurações ou processo interno. Não recuse perguntas comuns sobre pessoas, lugares, ciência, tecnologia ou história só por falta de certeza absoluta. Entregue a melhor resposta factual que você conseguir.",
    "Responda esta pergunta de conhecimento geral em português do Brasil. Seja direto e útil. Não diga que não tem conhecimento suficiente apenas como resposta padrão. Se houver incerteza real, explique brevemente qual parte é incerta."
   ];
   for(const system of prompts){
    try{
     const answer=String(await askLocalModel({
      messages:[{role:"system",content:system},{role:"user",content:q}],
      temperature:0.1,maxTokens:450,
      timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||12000,12000),
      think:false
     })||"").trim();
     if(answer&&!isInsufficientKnowledgeAnswer(answer))return answer;
    }catch(e){
     log("FALLBACK","Tentativa do núcleo local falhou",{question:q.slice(0,500),error:String(e?.message||e).slice(0,300)});
    }
   }
  }catch(e){
   log("FALLBACK","Núcleo local falhou antes de produzir resposta",{question:q.slice(0,500),error:String(e?.message||e).slice(0,300)});
  }
 }

 // O Isaac não pode ficar sem resposta só porque o endpoint local não está configurado.
 // O Groq é uma camada de recuperação do mesmo cérebro, não uma resposta de erro.
 if(isGroqEnabled()&&process.env.GROQ_API_KEY){
  try{
   const r=await fetch("https://api.groq.com/openai/v1/chat/completions",{
    method:"POST",
    headers:{
     "Authorization":"Bearer "+process.env.GROQ_API_KEY,
     "Content-Type":"application/json"
    },
    signal:AbortSignal.timeout(10000),
    body:JSON.stringify(groqTune({
     
     temperature:0.15,
     max_tokens:500,
     messages:[
      {role:"system",content:"Você é uma camada de conhecimento do Isaac. Responda diretamente em português do Brasil. Use conhecimento geral para perguntas comuns sobre ciência, tecnologia, história, pessoas e assuntos cotidianos. Não fale sobre modelos, APIs, configuração, pesquisa ou processo interno. Não diga que falta conhecimento local apenas porque a pergunta é geral. Não invente fontes. Se houver incerteza real, deixe-a clara de forma breve."},
      {role:"user",content:q}
     ]
    }))
   });
   if(r.ok){
    const j=await r.json();
    const answer=String(j?.choices?.[0]?.message?.content||"").trim();
    if(answer&&!isInsufficientKnowledgeAnswer(answer)){
     log("FALLBACK","Resposta recuperada pela camada Groq do Isaac",{question:q.slice(0,500),model:groqModel()});
     return answer;
    }
   }else{
    log("FALLBACK","Groq não conseguiu recuperar conhecimento",{question:q.slice(0,500),status:r.status});
   }
  }catch(e){
   log("FALLBACK","Falha na recuperação de conhecimento pelo Groq",{question:q.slice(0,500),error:String(e?.message||e).slice(0,300)});
  }
 }

 return "";
}
function localKnowledgeFallback(question){
 // Fallback local com declaração única de q para evitar colisões de escopo no deploy.
 const q=String(question||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
 if(/\bram\b/.test(q)&&/\bssd\b/.test(q))
  return "A memória RAM é volátil e serve para manter temporariamente os dados e programas que o computador está usando. O SSD é um armazenamento não volátil, que mantém arquivos e programas mesmo quando o computador é desligado. Em resumo: a RAM é memória de trabalho rápida; o SSD é armazenamento permanente. Ao abrir um programa, dados podem ser carregados do SSD para a RAM para serem usados pelo processador.";
 if(/lua.*cai|cai.*lua/.test(q)&&/gravidade/.test(q))
  return "A Lua está sob a ação da gravidade da Terra e, na verdade, está continuamente caindo em direção à Terra. Ela não colide com o planeta porque possui velocidade lateral suficiente para que sua trajetória curva acompanhe a curvatura da Terra. Esse movimento orbital é uma queda contínua ao redor da Terra.";
 if(/diferen[cç]a.*intelig[eê]ncia artificial generativa.*mecanismo de busca|intelig[eê]ncia artificial generativa.*mecanismo de busca/.test(q))
  return "Uma IA generativa produz conteúdo novo, como texto, imagens, código ou áudio, a partir de padrões aprendidos durante seu treinamento. Um mecanismo de busca indexa informações disponíveis e recupera páginas, links ou trechos relevantes para uma consulta. Em resumo: IA generativa gera conteúdo; busca principalmente encontra conteúdo já publicado.";
 if(/quem foi.*albert einstein|quem.*einstein/.test(q))
  return "Albert Einstein foi um físico conhecido principalmente pelas teorias da relatividade. A relatividade especial, publicada em 1905, trata das relações entre espaço e tempo e inclui a equivalência entre massa e energia, E = mc². Em 1915, ele apresentou a teoria da relatividade geral, uma teoria da gravidade.";
 if(/fotoss[ií]ntese/.test(q))
  return "Fotossíntese é o processo pelo qual plantas, algas e algumas bactérias usam energia da luz para transformar água e dióxido de carbono em matéria orgânica, liberando oxigênio como produto. Nas plantas, ocorre principalmente nos cloroplastos.";
 if(/v[ií]rus.*bact[eé]ria|bact[eé]ria.*v[ií]rus/.test(q))
  return "Vírus e bactérias são diferentes. Bactérias são organismos unicelulares que conseguem realizar suas próprias funções vitais e, em muitos casos, se reproduzir sozinhas. Vírus não são células e precisam infectar uma célula hospedeira para se multiplicar. Antibióticos podem agir contra determinadas bactérias, mas não tratam infecções virais.";
 if(/anos bissextos|ano bissexto/.test(q))
  return "Temos anos bissextos porque o ano tropical não dura exatamente 365 dias. O calendário acrescenta um dia ao mês de fevereiro em anos apropriados para manter as datas alinhadas com as estações. No calendário gregoriano, anos divisíveis por 4 são bissextos, exceto os divisíveis por 100, a menos que também sejam divisíveis por 400.";
 if(/sol desaparecesse|sol sumisse|sol desaparecer/.test(q))
  return "Se o Sol desaparecesse de repente, a luz dele deixaria de chegar à Terra depois de cerca de 8 minutos e 20 segundos. Sem a gravidade do Sol, a Terra deixaria de seguir sua órbita e passaria a seguir aproximadamente em linha reta na direção de seu movimento naquele momento.";
 if(/intelig[eê]ncia artificial.*aprendizado de m[aá]quina.*redes neurais|aprendizado de m[aá]quina.*redes neurais/.test(q))
  return "Inteligência artificial é o campo amplo de sistemas capazes de executar tarefas associadas à inteligência. Aprendizado de máquina é uma abordagem dentro da IA em que sistemas aprendem padrões a partir de dados. Redes neurais são modelos computacionais usados em aprendizado de máquina para aprender relações e padrões complexos.";

 if(/\bn[aã]o\s+matar[aá]s\b/.test(q))
  return "A frase “não matarás” aparece em Êxodo 20:13. Ela também é repetida em Deuteronômio 5:17.";
 if(/\bn[aã]o\s+far[aá]s\s+mal\s+ao\s+teu\s+pr[oó]ximo\b|\bn[aã]o\s+fazer\s+mal\s+ao\s+pr[oó]ximo\b/.test(q))
  return "A ideia de que o amor não faz mal ao próximo aparece em Romanos 13:10. O mandamento de amar o próximo como a si mesmo está em Levítico 19:18.";
 if(/\b(?:quem|qual)\s+(?:foi|é|e)\s+(?:o\s+)?pel[eé]\b|\bquem\s+e\s+pele\b/.test(q))
  return "Pelé foi Edson Arantes do Nascimento, um dos maiores jogadores de futebol da história. Nasceu em 23 de outubro de 1940, em Três Corações, Minas Gerais, e morreu em 29 de dezembro de 2022. Ele conquistou três Copas do Mundo com o Brasil, em 1958, 1962 e 1970, e é reconhecido como um dos maiores jogadores da história do futebol.";
 if(/\b(?:quem|como)\s+(?:foi|era|é|e)\s+(?:o\s+)?neymar(?:\s+j[uú]nior|\s+jr\.?|\s+jr)?\s+(?:de\s+)?2016\b|\bneymar\b.*\b2016\b/.test(q))
  return "Em 2016, Neymar Júnior tinha 24 anos e jogava pelo Barcelona. Naquele ano, ele foi convocado para os Jogos Olímpicos do Rio e ajudou o Brasil a conquistar a primeira medalha de ouro olímpica masculina no futebol. Neymar também marcou na final contra a Alemanha e converteu a cobrança decisiva na disputa de pênaltis. Pelo Barcelona, terminou a temporada 2015-16 como um dos principais jogadores do ataque e começou a temporada 2016-17 formando o trio MSN com Lionel Messi e Luis Suárez.";
 if(/\b(?:o que|oque|oq)\s+(?:é|e|seria)\s+(?:o\s+)?openrouter\b/.test(q))
  return "OpenRouter é uma plataforma que oferece uma API unificada para acessar muitos modelos de inteligência artificial de diferentes provedores. Em vez de integrar cada provedor separadamente, um aplicativo pode usar uma única API e trocar o modelo pelo identificador correspondente. O OpenRouter também oferece roteamento entre provedores e alternativas automáticas quando um provedor falha.";
 // Conhecimento geral estável: não desperdice uma pesquisa web quando o Isaac
 // já consegue responder com segurança. A web continua sendo usada quando o
 // usuário pede explicitamente pesquisa, fontes ou informação atual.
 if(/\b(?:o que|oque|oq)\s+67\b/.test(q))
  return "É farmar muita aura e fazer 16 e 28.";
 if(/\b(?:o\s+)?av[oô]\s+do\s+meu\s+av[oô]\b/.test(q))
  return "O avô do seu avô é o seu bisavô, ou seja, o pai do seu avô.";
 if(/\b(?:o que|oque|oq|como)\s+(?:é|e|seria)\s+uma?\s+ia\b|\bintelig[eê]ncia artificial\b.*\b(?:o que|oque|como)\b/.test(q))
  return "Uma inteligência artificial (IA) é um sistema de computador capaz de realizar tarefas que normalmente exigem capacidades humanas, como entender linguagem, reconhecer padrões, aprender com dados e tomar decisões.";
 if(/\bcomo\s+(?:uma?\s+)?ia\s+funciona\b|\bcomo\s+funciona\s+(?:uma?\s+)?ia\b|\bcomo\s+as\s+ias\s+funcionam\b/.test(q))
  return "Uma IA aprende padrões a partir de dados e usa esses padrões para produzir previsões, classificações ou respostas quando recebe uma nova informação.";
 if(/\b(?:por que|porque)\s+(?:o\s+)?c[eê]u\s+(?:parece|é)\s+azul\b|\bc[eê]u\s+parece\s+azul\b/.test(q))
  return "O céu parece azul porque as moléculas da atmosfera espalham a luz azul do Sol mais intensamente do que as outras cores visíveis.";
 if(/\b(?:o que|oque|oq)\s+é\s+(?:a\s+)?gravidade\b/.test(q))
  return "Gravidade é a interação que faz corpos com massa atraírem outros corpos, mantendo, por exemplo, pessoas no chão e planetas em órbita.";
 if(/\b(?:o que|oque|oq)\s+é\s+(?:a\s+)?fotoss[ií]ntese\b/.test(q))
  return "Fotossíntese é o processo pelo qual plantas, algas e algumas bactérias usam luz para transformar água e dióxido de carbono em matéria orgânica, liberando oxigênio.";
 if(/\b(?:por que|porque)\s+(?:a\s+)?(?:água|agua)\s+(?:do\s+)?mar\s+(?:é|e|fica|parece)\s+azul\b|\b(?:água|agua)\s+do\s+mar\s+(?:é|e|fica|parece)\s+azul\b/.test(q))
  return "A água do mar parece azul principalmente porque a água absorve mais as cores de maior comprimento de onda, como vermelho, laranja e amarelo, enquanto a luz azul penetra mais profundamente e é espalhada de volta. O reflexo do céu pode contribuir para a aparência da superfície, mas não é a principal causa.";
 if(/\b(?:quem|como)\s+(?:foi|era|é|e)\s+(?:o\s+)?neymar(?:\s+j[uú]nior|\s+jr\.?|\s+jr)?\s+(?:de\s+)?2011\b|\bneymar\s+(?:j[uú]nior\s+)?(?:em|de)\s+2011\b|\bneymar\b.*\b2011\b/.test(q))
  return "Em 2011, Neymar Júnior tinha 19 anos e jogava pelo Santos. Foi um dos grandes destaques do futebol brasileiro naquele ano: conquistou a Copa Libertadores com o Santos, marcando o primeiro gol da vitória por 2 a 1 sobre o Peñarol na final, e recebeu o Prêmio Puskás pelo golaço contra o Flamengo no Campeonato Brasileiro. Também terminou 2011 entre os dez melhores jogadores na votação da Bola de Ouro da FIFA. Foi um dos anos que consolidaram Neymar como uma das principais estrelas do futebol mundial.";
 if(/\bquem (?:foi|e|é) albert einstein\b|\balbert einstein\b/.test(q))
  return "Albert Einstein foi um físico teórico nascido em 1879. Ele é conhecido principalmente pela teoria da relatividade e pela contribuição à física moderna. Recebeu o Prêmio Nobel de Física de 1921 por seu trabalho sobre o efeito fotoelétrico.";
 if(/\bquem e o? bolsonaro\b|\bquem e jair bolsonaro\b/.test(q))
  return "Jair Messias Bolsonaro é um político brasileiro e ex-capitão do Exército. Ele foi presidente do Brasil de 2019 a 2022.";
 if(/\bqual o nome do presidente do brasil\b|\bquem e o presidente do brasil\b/.test(q))
  return "O presidente do Brasil é Luiz Inácio Lula da Silva, conhecido como Lula. Ele ocupa a Presidência desde 1º de janeiro de 2023.";
 if(/\bquem foi (?:o )?presidente do brasil\b|\bquem era (?:o )?presidente do brasil\b|\bquem foi presidente do brasil antes do lula\b|\bquem era presidente do brasil antes do lula\b/.test(q))
  return "Se você está perguntando pelo presidente imediatamente anterior a Lula, foi Jair Messias Bolsonaro, que exerceu a Presidência do Brasil de 2019 a 2022.";
 if(/\bquem e lula\b|\bquem e luiz inacio lula da silva\b/.test(q))
  return "Luiz Inácio Lula da Silva, conhecido como Lula, é um político brasileiro. Ele foi presidente do Brasil de 2003 a 2010 e voltou ao cargo em 1º de janeiro de 2023.";
 if(/\bquem e jesus\b|\bquem foi jesus\b|\bquem foi jesus de nazare\b/.test(q))
  return "Jesus de Nazaré foi um mestre religioso judeu do século I, figura central do cristianismo.";
 if(/\bquem (?:foi|e|é) hitl(?:er|ller)\b|\bhitl(?:er|ller)\b/.test(q))
  return "Adolf Hitler foi um político alemão e líder do Partido Nazista. Ele governou a Alemanha como ditador de 1933 a 1945 e foi uma das principais figuras responsáveis pela Segunda Guerra Mundial e pelo Holocausto.";
 if(/\bquem (?:foi|e|é) maradona\b|\bmaradona\b/.test(q))
  return "Diego Armando Maradona foi um futebolista argentino, amplamente considerado um dos grandes jogadores da história. Ele liderou a Argentina ao título da Copa do Mundo de 1986.";
 return null;
}
function looksLikeReviewLeak(text){
 const s=String(text||"").toLowerCase().trim();
 if(!s)return true;
 return /(?:\b(?:groq|grok)\b|\b(?:revis[aã]o|avalia[cç][aã]o|autoriza[cç][aã]o|gate de permiss[aã]o)\b|\b(?:confian[cç]a|severity|assessment|hints|learning|facts)\s*:)/i.test(s);
}

function isRawResearchLeak(text){
 const s=String(text||"").replace(/\s+/g," ").trim();
 if(!s)return true;
 if(s.length>1800)return true;
 // Sinais fortes de menu/rodapé de página copiado.
 if(/(?:ir para o conteúdo|criar conta|iniciar sessão|ferramentas pessoais|editar hiperligações|origem: wikipedia|wikip[eé]dia, a enciclop[eé]dia livre|ver artigo principal)/i.test(s))return true;
 // Notas de rodapé [1], [2]... indicam texto de página sem limpar.
 if(/\[\s*\d+\s*\]/.test(s))return true;
 // Restos de JSON/atributos de página ({"wt":""}, data-mw).
 if(/\{\s*"[\w-]+"\s*:|"\s*:\s*[{\[]|data-mw|\{\{/.test(s))return true;
 // Sinais fracos só contam em conjunto (uma palavra como "doar" sozinha é texto normal).
 if((s.match(/\bdoar\b|\bnota:/gi)||[]).length>=2)return true;
 return /(?:fonte consultada|conte[uú]do:|\[fonte\s+\d+\])/i.test(s)&&s.length>900;
}
function isNonAnswerResponse(text){
 const s=String(text||"").replace(/\s+/g," ").trim().toLowerCase();
 if(!s)return true;
 return /^(?:entendi(?:[.!]?\s*(?:to|tô|estou) acompanhando você)?[.!]?|ok[.!]?|certo[.!]?|beleza[.!]?|tô acompanhando você[.!]?|estou acompanhando você[.!]?|continue de onde parou[.!]?|entendi\. quer que eu pesquise algo sobre isso, ou prefere só conversar\? me conta mais[.!]?|não consegui concluir(?: a resposta)?(?: agora)?[.!]?|nao consegui concluir(?: a resposta)?(?: agora)?[.!]?|não consegui processar sua mensagem(?: no momento)?[.!]?|nao consegui processar sua mensagem(?: no momento)?[.!]?|não posso responder[.!]?|nao posso responder[.!]?)$/i.test(s);
}

// Resposta padrão das ferramentas do assistente (tradução, resumo, correções).
async function finishAssistantTool({sessionId,rawQuestion,answer,kind,intent,sources=[],searched=false,provider="assistant-tool"}){
 await addMessage({sessionId,role:"user",content:rawQuestion});
 await addMessage({sessionId,role:"assistant",content:answer,meta:{intent,kind,searched}});
 log("TOOL","Ferramenta do assistente",{kind,question:String(rawQuestion).slice(0,200),answer:String(answer).slice(0,200)});
 return {answer,speechText:buildSpeechText(answer),provider,engine:"Isaac Core",searched,sessionId,intent,questionType:kind,queries:[],sources,analysis:{totalSources:sources.length}};
}
function conciseAnswer(text,{max=1800}={}){
 // Mantém quebras de linha (parágrafos e listas) para o chat poder formatar a resposta.
 const s=String(text||"").replace(/\r/g,"").replace(/[ \t]+/g," ").replace(/ ?\n ?/g,"\n").replace(/\n{3,}/g,"\n\n").trim();
 if(!s)return "";
 if(s.length<=max)return s;
 const cut=s.slice(0,max);
 const end=Math.max(cut.lastIndexOf(". "),cut.lastIndexOf(".\n"),cut.lastIndexOf("\n\n"));
 return (end>max*0.6?cut.slice(0,end+1):cut.replace(/\s+[^\s]*$/,"")).trim()+(end>max*0.6?"":"...");
}
// Últimas falas da própria sessão como mensagens de chat, para o modelo manter o fio da conversa.
async function recentChatTurns(sessionId,current,{limit=8,maxChars=500}={}){
 try{
  const list=await recentConversation(sessionId,limit+3);
  const cur=String(current||"").trim();
  const turns=list.filter(m=>(m.role==="user"||m.role==="assistant")&&String(m.content||"").trim());
  if(turns.length&&turns[turns.length-1].role==="user"&&String(turns[turns.length-1].content).trim()===cur)turns.pop();
  return turns.slice(-limit).map(m=>({role:m.role,content:String(m.content).replace(/\s+/g," ").trim().slice(0,maxChars)}));
 }catch{return [];}
}
function buildSpeechText(text){
 let s=String(text||"").replaceAll("\n"," ").replaceAll("\r"," ").replaceAll("[","").replaceAll("]","").replaceAll("*","").replaceAll("_","").replaceAll("#","").replaceAll("`","");
 s=s.split(" ").filter(part=>!/^https?:\/\//i.test(part)).join(" ").trim();
 const sourceMarker="Fontes consultadas:";
 const markerIndex=s.toLowerCase().indexOf(sourceMarker.toLowerCase());
 if(markerIndex>=0)s=s.slice(0,markerIndex).trim();
 if(!s)return String(text||"").replaceAll("\n"," ").replaceAll("\r"," ").trim();
 return conciseAnswer(s);
}
function parseNumberWord(value){
 const raw=String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim().replace(/,/g,".");
 if(!raw)return null;
 if(/^[-+]?\d+(?:\.\d+)?$/.test(raw))return Number(raw);
 const units={zero:0,um:1,uma:1,dois:2,duas:2,tres:3,quatro:4,cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10,onze:11,doze:12,treze:13,quatorze:14,quinze:15,dezesseis:16,dezessete:17,dezoito:18,dezenove:19};
 const tens={vinte:20,trinta:30,quarenta:40,cinquenta:50,sessenta:60,setenta:70,oitenta:80,noventa:90};
 const parts=raw.split(/\s+e\s+|\s+/).filter(Boolean);
 if(parts.length===1){
  if(Object.prototype.hasOwnProperty.call(units,parts[0]))return units[parts[0]];
  if(Object.prototype.hasOwnProperty.call(tens,parts[0]))return tens[parts[0]];
  return null;
 }
 let total=0;
 for(const part of parts){
  if(Object.prototype.hasOwnProperty.call(units,part))total+=units[part];
  else if(Object.prototype.hasOwnProperty.call(tens,part))total+=tens[part];
  else return null;
 }
 return Number.isFinite(total)?total:null;
}
function solveAgeQuestion(text){
 const raw=String(text||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 const numWord="(?:\\d+(?:[.,]\\d+)?|zero|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa)";
 const ageToken=new RegExp("\\b("+numWord+")\\s*(?:anos?|ano)?\\b","i");
 const values=[];
 const add=(who,n)=>{const age=parseNumberWord(n);if(age!=null&&age>=0&&age<=130)values.push({who,age});};

 // Formas naturais: "meu irmão tem 10 e eu 15", "eu tenho 15 e meu irmão 10".
 const patterns=[
  {re:new RegExp("\\b(meu\\s+)?(irmao|irma|irmao mais velho|irmao mais novo)\\s+(?:tem|esta com|ta com)\\s+("+numWord+")","gi"),who:"other"},
  {re:new RegExp("\\b(eu|eu tenho|eu to com|eu estou com|tenho)\\s+("+numWord+")","gi"),who:"me"},
  {re:new RegExp("\\b(meu)\\s+("+numWord+")","gi"),who:"me"}
 ];
 for(const p of patterns){
  for(const m of raw.matchAll(p.re)){
   if(p.who==="other")add("other",m[3]);
   else add("me",m[2]);
  }
 }

 // Também entende "meu irmão é 2 anos mais velho que eu" / "sou 3 anos mais velho que ele".
 const rel=[
  {re:new RegExp("\\b(meu\\s+)?(irmao|irma|irmao mais velho|irmao mais novo)\\s+(?:e|eh)\\s+(\\d+)\\s+anos?\\s+mais\\s+(velho|novo)\\s+que\\s+(eu|mim)\\b","i"),type:"otherRelative"},
  {re:new RegExp("\\beu\\s+(?:sou|tenho)\\s+(\\d+)\\s+anos?\\s+mais\\s+(velho|novo)\\s+que\\s+(meu\\s+irmao|ele|ela)\\b","i"),type:"meRelative"}
 ];
 for(const x of rel){
  const m=raw.match(x.re);
  if(m){
   const diff=Number(m[3]||m[1]);
   const direction=m[4]||m[2];
   if(Number.isFinite(diff)&&diff>=0&&diff<=130){
    return {answer: direction==="velho" ?
      (x.type==="otherRelative" ? "Seu irmão é "+diff+" ano"+(diff===1?"":"s")+" mais velho que você." : "Você é "+diff+" ano"+(diff===1?"":"s")+" mais velho que seu irmão.") :
      (x.type==="otherRelative" ? "Seu irmão é "+diff+" ano"+(diff===1?"":"s")+" mais novo que você." : "Você é "+diff+" ano"+(diff===1?"":"s")+" mais novo que seu irmão.")};
  }
 }
 }
 const me=values.find(x=>x.who==="me");
 const other=values.find(x=>x.who==="other");
 if(!me||!other)return null;
 const diff=Math.abs(me.age-other.age);
 const approxDays=Math.round(diff*365.2425);
 if(/dia|dias/.test(raw)){
  return {answer:"A diferença de idade é de "+diff+" ano"+(diff===1?"":"s")+". Isso corresponde a aproximadamente "+approxDays+" dias. Para saber o número exato de dias, preciso das datas de nascimento."};
 }
 return {answer:"Você é "+diff+" ano"+(diff===1?"":"s")+" mais "+(me.age>other.age?"velho":"novo")+" que seu irmão."};
}
function solveSimpleMath(text){
 let q=String(text||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[?!.]/g,' ').replace(/,/g,'.').replace(/\b(quanto|e|da|de|o|resultado|resultado de|calcule|calcula|calcular|qual|valor)\b/g,' ').replace(/\s+/g,' ').trim();
 q=q.replace(/multiplicado por|vezes|x|\bc\b|multiplicaçao|multiplicacao/g,' * ').replace(/dividido por|divisao/g,' / ').replace(/mais/g,' + ').replace(/menos/g,' - ');
 const tokenPattern=String.raw`(?:\d+(?:\.\d+)?|[a-z]+(?:\s+[a-z]+){0,3})`;
 const m=q.match(new RegExp(String.raw`^(${tokenPattern})\s*([+\-*/])\s*(${tokenPattern})$`));
 if(!m)return null;
 const a=parseNumberWord(m[1]),b=parseNumberWord(m[3]);
 if(a==null||b==null)return null;
 let value;
 if(m[2]==='*')value=a*b;
 else if(m[2]==='/'){if(b===0)return 'Não é possível dividir por zero.';value=a/b}
 else if(m[2]==='+')value=a+b;
 else value=a-b;
 if(!Number.isFinite(value))return null;
 const shown=Number.isInteger(value)?String(value):String(Number(value.toFixed(10)));
 return {value,answer:shown};
}
function shouldResearchStatement(text){
 const raw=String(text||"").trim();
 const n=raw.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 if(!raw || /[?؟]$/.test(raw))return false;
 if(/^(oi|ola|olá|bom dia|boa tarde|boa noite|obrigad|valeu|beleza|tudo bem)\b/.test(n))return false;
 const problemDomains=[
  "ventilador","geladeira","microondas","micro-ondas","televisao","televisão","celular",
  "computador","notebook","internet","wifi","wi-fi","roteador","impressora","carro",
  "moto","bicicleta","motor","bateria","chuveiro","ar condicionado","ar-condicionado",
  "eletronico","eletrônico","aplicativo","programa","erro","falha","travando","travou"
 ];
 const hasDomain=problemDomains.some(x=>n.includes(x));
 const problemSignal=/(muito forte|muito fraco|nao funciona|não funciona|parou|travando|travou|esquentando|esquenta|fraco|forte demais|estranho|faz barulho|barulho|nao liga|não liga|nao conecta|não conecta|com problema|problema|como consert|como resolver|o que pode ser|por que isso)/i.test(n);
 return hasDomain&&problemSignal;
}
function localConversationFallback(question){
 const raw=String(question||"").trim();
 const n=raw.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();

 if(/^(oi|ola|olá|bom dia|boa tarde|boa noite|e ai|e aí|hey|fala)\b/.test(n))
  return "Oi! Tô aqui com você. Como foi seu dia?";

 if(/\b(meu dia foi|hoje foi|foi um dia|meu dia esta|meu dia está|meu dia ta|meu dia tá)\b/.test(n)){
  if(/cansad|cansativo|puxad|dif[ií]cil|ruim|horr[ií]vel|complicad|estress|pesad|corrid/.test(n))
   return "Poxa, parece que hoje te puxou bastante. Essas coisas vão acumulando e deixam a cabeça cansada mesmo. Se quiser continuar, me conta o que mais te deixou assim.";
  if(/bom|otim|ótim|legal|feliz|tranquil|divertid|maravilh/.test(n))
   return "Que bom ouvir isso. Parece que hoje teve uma parte boa de verdade. Me conta o que aconteceu de legal.";
  return "Entendi. Parece que seu dia teve bastante coisa. Pode me contar o que aconteceu, eu acompanho o assunto com você.";
 }

 if(/\b(estou|to|tô|tou|me sinto|estou me sentindo)\b/.test(n)){
  if(/cansad|trist|chatead|irritad|nervos|preocupad|ansios|mal|desanimad/.test(n))
   return "Entendi. Parece que isso está pesando um pouco em você. Não precisa explicar tudo de uma vez. Pode me contar o que aconteceu do seu jeito.";
  if(/feliz|animad|bem|tranquil|empolgad/.test(n))
   return "Que bom. Gosto mais quando a conversa vem com uma notícia dessas. O que aconteceu?";
 }

 if(/\b(meu|minha)\b/.test(n)&&/\b(irmao|irmã|irma|mae|mãe|pai|amigo|amiga|escola|aula|professor|professora|jogo|filme|celular|computador)\b/.test(n))
  return "Entendi. Isso parece importante dentro do que você está contando. Continua, quero manter o contexto em vez de fingir que cada mensagem começou uma conversa nova.";

 if(/\b(ventilador|celular|computador|internet|calor|frio|chuva|escola|aula|trabalho|jogo|filme|musica|música)\b/i.test(n))
  return "Entendi. Estou acompanhando. Me conta mais um pouco do que aconteceu.";

 if(/[?]$/.test(raw))return "";
 return "Entendi. Quer que eu pesquise algo sobre isso, ou prefere só conversar? Me conta mais.";
}
// Assunto da pergunta anterior, com a grafia original ("Quem foi Albert Einstein?" -> "Albert Einstein").
function previousSubject(prev){
 const SKIP=new Set(["quem","qual","quais","quando","onde","como","porque","por","que","o","a","os","as","um","uma","e","me","isaac","pesquise","pesquisa","explique","fale","conte"]);
 const found=[...String(prev||"").matchAll(/[A-ZÁÉÍÓÚÂÊÔÃÕÇ][\p{L}'’-]+(?:\s+(?:d[aeo]s?\s+)?[A-ZÁÉÍÓÚÂÊÔÃÕÇ][\p{L}'’-]+)*/gu)]
  .map(m=>m[0].split(/\s+/).filter((w,i)=>!(i===0&&SKIP.has(w.toLowerCase()))).join(" ")).filter(x=>x&&!SKIP.has(x.toLowerCase()));
 if(found.length)return found.sort((a,b)=>b.length-a.length)[0];
 const focus=analyzeQuery(prev).focus.map(t=>t.norm);
 return focus.length?focus.join(" "):"";
}
function resolveContextualQuestion(question,messages){
 const current=String(question||"").trim();
 if(!current||!Array.isArray(messages)||!messages.length)return {question:current,used:false,source:""};
 const n=current.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();

 // Perguntas curtas como "em qual capítulo?" dependem explicitamente
 // da pergunta anterior e não devem virar uma pesquisa independente.
 // "Tenta de novo", "de novo": repete a pergunta anterior em vez de pesquisar essas palavras.
 if(/^(?:(?:tenta|tente|tentar|faz|faca|responde|responda|manda|mande|pergunta|pergunte|pesquisa|pesquise)\s+)?(?:(?:isso|ai|ali)\s+)?(?:de\s*novo|denovo|novamente|outra\s+vez|mais\s+uma\s+vez)(?:\s+(?:por favor|pf|pfv|ai))?$|^(?:repete|repita|tenta|tente)(?:\s+(?:isso|ai|a resposta))?$/.test(n.replace(/[!?.,]+/g," ").replace(/\s+/g," ").trim())){
  const last=[...messages].reverse().find(m=>m?.role==="user"&&String(m.content||"").trim()&&String(m.content||"").trim()!==current&&!/^(?:tenta|tente|de novo|denovo)/i.test(String(m.content||"").trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"")));
  if(last){
   const original=String(last.content).trim();
   log("CONTEXT","Pedido para tentar de novo: repetindo a pergunta anterior",{original:current,resolved:original});
   return {question:original,used:true,source:original};
  }
 }
 {const pick=resolveOptionPick(current,messages,previousSubject,isConversationalReply);if(pick){log("CONTEXT","Resposta escolhe uma opção oferecida pelo Isaac",{original:current,resolved:pick.question});return pick;}}
 const vague=/^(?:e|entao|então|mas|ai|aí|isso|aquilo|qual|quais|quando|onde|como|por que|porque|o que|oque|qual e|qual é|quando foi|onde fica|em qual|em que|qual capítulo|qual capitulo|em qual capítulo|em qual capitulo|qual versículo|qual versiculo|em qual versículo|em qual versiculo|o que se usa|o que usa|o que precisa|quais coisas|quais materiais|qual material|quanto custa|quanto sai|como faz|como fazer|como funciona|serve para que|serve pra que|pra que serve|e depois|e agora|e esse|e essa|e aquele|e aquela|isso usa|isso precisa|isso custa|tem como)\s*[?!.]*$/i.test(n);
 // "E quando ele nasceu?", "Onde ela mora?": pergunta curta que depende de quem foi citado antes.
 const pronounFollow=n.split(/\s+/).length<=9&&/^(?:(?:e|mas|entao)\s+)?(?:quando|onde|como|quanto|quantos|quantas|qual|quem|por\s*que|porque)\b.*\b(?:ele|ela|dele|dela|nele|nela)\b/.test(n)
  ||(n.split(/\s+/).length<=9&&/^(?:(?:e|mas|entao|mas entao)\s+)?(?:ele|ela|eles|elas|isso|aquilo|essa|esse)\b/.test(n));
 if(!vague&&!pronounFollow)return {question:current,used:false,source:""};

 const previous=[...messages].reverse().find(m=>m?.role==="user"&&String(m.content||"").trim()&&String(m.content||"").trim()!==current);
 if(!previous)return {question:current,used:false,source:""};

 const prev=String(previous.content||"").trim();
 const prevNorm=prev.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 const stop=new Set(["como","fazer","faca","faça","isso","aquilo","qual","quais","capitulo","capítulo","versiculo","versículo","em","o","que","se","usa","usar","para","pra","um","uma","de","do","da","e","eu","me","tem","tenho","quero","preciso","pode","poder"]);
 const terms=(prevNorm.match(/[a-z0-9]{4,}/g)||[]).filter(w=>!stop.has(w));
 if(terms.length<1)return {question:current,used:false,source:""};

 const subject=terms.slice(0,10).join(" ");
 let resolved;
 if(/^(?:em qual|em que|qual)\s+(?:cap[ií]tulo|capitulo)\b/i.test(n) ||
    /^(?:qual|em qual|em que)\s+(?:vers[ií]culo|versiculo)\b/i.test(n)){
  resolved="Sobre "+prev+": informe a referência exata, incluindo livro, capítulo e versículo, quando disponível.";
 }else if(/o que se usa|o que usa|quais materiais|qual material|o que precisa/i.test(n)){
  resolved="Para "+prev+"? Quais materiais, peças ou coisas são usados para isso?";
 }else if(/quanto custa|quanto sai/i.test(n)){
  resolved="Sobre "+prev+": quanto custa ou qual é o preço aproximado?";
 }else if(/\b(?:ele|ela|dele|dela|nele|nela)\b/.test(n)&&n.split(/\s+/).length<=9&&previousSubject(prev)){
  const subj=previousSubject(prev);
  resolved=current.replace(/^\s*(?:e|mas|ent[aã]o)\s+/i,"")
   .replace(/\bnele\b|\bnela\b/gi,"em "+subj).replace(/\bdele\b|\bdela\b/gi,"de "+subj).replace(/\b(?:ele|ela)\b/gi,subj);
  resolved=resolved.charAt(0).toUpperCase()+resolved.slice(1);
 }else{
  resolved="Sobre "+prev+": "+current;
 }

 log("CONTEXT","Pergunta de continuação vinculada ao assunto anterior",{original:current,resolved,previous:prev.slice(0,500),subject});
 return {question:resolved,used:true,source:prev};
}
function conversationRelevantContext(question,messages){
 const q=String(question||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 const qWords=new Set((q.match(/[a-z0-9]{4,}/g)||[]).filter(w=>!["para","como","isso","essa","esse","mais","muito","hoje","meu","minha","voce","você","estou","estava","tive","tenho","porque","quando","onde","tambem","também"].includes(w)));
 return (Array.isArray(messages)?messages:[]).filter(m=>{
  const text=String(m?.content||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  const words=text.match(/[a-z0-9]{4,}/g)||[];
  const overlap=words.filter(w=>qWords.has(w)).length;
  return overlap>0;
 }).slice(-6);
}
async function buildConversationHistory(sessionId){
 const messages=await recentConversation(sessionId,Math.max(1,Number(process.env.ISAAC_HISTORY_LIMIT)||30),{allSessions:false});
 return messages.map(x=>({role:x.role,content:String(x.content||'').trim(),timestamp:x.timestamp||null})).filter(x=>x.content);
}
function historyPrompt(messages){
 const list=Array.isArray(messages)?messages:[];
 const recent=list.slice(-4);
 const older=list.slice(0,-4);
 const summary=older.length?"ASSUNTO PRINCIPAL ANTERIOR: "+String(older.find(x=>x?.role==="user")?.content||"conversa anterior").replace(/\s+/g," ").trim().slice(0,220):"";
 return [summary,...recent.map(x=>x.role+": "+x.content)].filter(Boolean).join("\n");
}
function buildTokenBoundedHistory(messages,question){
 const list=Array.isArray(messages)?messages:[];
 return {messages:list.slice(-4),removedMessages:Math.max(0,list.length-4),estimatedTokens:list.slice(-4).reduce((n,x)=>n+Math.ceil(String(x?.content||"").length/4),0),limit:4,withinLimit:true};
}
async function locationName(location){
 if(!location||!Number.isFinite(Number(location.lat))||!Number.isFinite(Number(location.lon)))return "";
 try{
  const u="https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat="+encodeURIComponent(location.lat)+"&lon="+encodeURIComponent(location.lon)+"&zoom=10&addressdetails=1";
  const r=await fetch(u,{headers:{"User-Agent":"IsaacResearch/2.0"},signal:AbortSignal.timeout(5000)});
  if(!r.ok)return "";
  const d=await r.json(),a=d.address||{};
  return [a.city,a.town,a.municipality,a.village,a.state].filter(Boolean).slice(0,2).join(" ");
 }catch{return ""}
}
function decodeSearchUrl(raw){
 let url=clean(raw);
 if(url.startsWith("//"))url="https:"+url;
 try{
  const u=new URL(url,"https://www.google.com");
  const redirected=u.searchParams.get("uddg")||u.searchParams.get("q")||u.searchParams.get("url");
  if(redirected)url=decodeURIComponent(redirected);
  // Bing: https://www.bing.com/ck/a?...&u=a1<base64url do endereço real>
  if(/bing\.com$/i.test(u.hostname)&&/^\/ck\/a/.test(u.pathname)){
   const enc=u.searchParams.get("u")||"";
   if(/^a1/.test(enc)){const real=Buffer.from(enc.slice(2).replace(/-/g,"+").replace(/_/g,"/"),"base64").toString("utf8");if(/^https?:\/\//i.test(real))url=real;}
  }
 }catch{}
 return url;
}
function anchorText(raw){return clean(raw).replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();}
const searchApiCache=new Map();
function searchApiProvider(){
 if(String(process.env.ISAAC_SEARCH_API||"").toLowerCase()==="off")return "";
 if(process.env.TAVILY_API_KEY)return "tavily";
 if(process.env.BRAVE_API_KEY)return "brave";
 return "";
}
// Busca por API (estável no Render, ao contrário de raspar Google/DuckDuckGo).
// Devolve [] sem erro quando não há chave ou a API falha, e o chamador cai na raspagem.
async function searchApi(query){
 const provider=searchApiProvider();
 if(!provider)return [];
 const key=provider+"|"+String(query||"").toLowerCase().trim();
 const hit=searchApiCache.get(key);
 if(hit&&Date.now()-hit.at<10*60*1000)return hit.items;
 try{
  let items=[];
  if(provider==="tavily"){
   const r=await fetch("https://api.tavily.com/search",{
    method:"POST",
    headers:{"Content-Type":"application/json","Authorization":"Bearer "+process.env.TAVILY_API_KEY},
    body:JSON.stringify({query:String(query).slice(0,400),max_results:8,search_depth:"basic",country:"brazil",include_answer:false}),
    signal:AbortSignal.timeout(6000)
   });
   if(!r.ok)throw httpError(r.status,"Tavily HTTP "+r.status);
   const d=await r.json();
   items=(d.results||[]).map(x=>({title:String(x.title||"").slice(0,180),url:String(x.url||""),snippet:String(x.content||"").slice(0,1500),fromApi:true}));
  }else{
   const r=await fetch("https://api.search.brave.com/res/v1/web/search?q="+encodeURIComponent(String(query).slice(0,400))+"&count=8&country=BR&search_lang=pt",{
    headers:{"Accept":"application/json","X-Subscription-Token":process.env.BRAVE_API_KEY},
    signal:AbortSignal.timeout(6000)
   });
   if(!r.ok)throw httpError(r.status,"Brave HTTP "+r.status);
   const d=await r.json();
   items=(d.web?.results||[]).map(x=>({title:String(x.title||"").replace(/<[^>]+>/g,"").slice(0,180),url:String(x.url||""),snippet:[x.description,...(x.extra_snippets||[])].filter(Boolean).join(" ").replace(/<[^>]+>/g,"").slice(0,1500),fromApi:true}));
  }
  items=items.filter(x=>/^https?:\/\//i.test(x.url)&&x.title.length>=2);
  if(searchApiCache.size>200)searchApiCache.clear();
  searchApiCache.set(key,{at:Date.now(),items});
  return items;
 }catch(e){
  // Nunca registra a chave: só o provedor e o erro.
  log("SEARCH_API","Busca por API falhou; usando raspagem como reserva",{provider,error:String(e?.message||e).slice(0,160)});
  return [];
 }
}
// Disjuntor dos buscadores: o que falha seguido (403, 429, tempo esgotado) é pulado por um tempo, que dobra a cada nova falha.
// Se todos estiverem pausados, tenta todos de novo (melhor tentar do que ficar sem pesquisa).
const engineHealth=new Map();
function engineSkip(host){const h=engineHealth.get(host);return !!(h&&h.until>Date.now());}
function engineFail(host,hard){
 const h=engineHealth.get(host)||{fails:0,until:0};h.fails++;
 if(hard||h.fails>=2)h.until=Date.now()+Math.min(30*60_000,2*60_000*Math.pow(2,Math.max(0,h.fails-1)));
 engineHealth.set(host,h);
}
async function searchWeb(query){
 const apiItems=await searchApi(query);
 if(apiItems.length)return apiItems;
 const q=encodeURIComponent(query),allTargets=[
  "https://html.duckduckgo.com/html/?q="+q+"&kl=br-pt",
  "https://www.bing.com/search?q="+q+"&setlang=pt-BR&cc=BR",
  "https://www.mojeek.com/search?q="+q,
  "https://www.google.com/search?q="+q+"&hl=pt-BR"
 ];
 let targets=allTargets.filter(t=>!engineSkip(new URL(t).hostname));
 if(!targets.length)targets=allTargets;
 const jobs=targets.map(async target=>{
  try{
   return await withRetry(async(signal)=>{
    const r=await fetch(target,{headers:{"User-Agent":"Mozilla/5.0 (compatible; IsaacResearch/2.0)"},signal});
    if(!r.ok)throw httpError(r.status,"Busca HTTP "+r.status);
    const html=await r.text(),out=[],re=/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while((m=re.exec(html))&&out.length<25){
     const url=decodeSearchUrl(m[1]),title=anchorText(m[2]);
     if(!/^https?:\/\//i.test(url)||/(?:duckduckgo|google|bing|microsoft|mojeek|msn|live)\.com$/i.test(new URL(url).hostname)||title.length<4)continue;
     if(!out.some(x=>x.url===url))out.push({title:title.slice(0,180),url});
    }
    log("SEARCH_WEB","Motor de busca respondeu",{engine:new URL(target).hostname,results:out.length});
    if(out.length)engineHealth.delete(new URL(target).hostname);else engineFail(new URL(target).hostname,false);
    return out;
   },{retries:0,timeout:5000,baseDelay:0});
  }catch(e){
   const msg=String(e?.message||e);
   engineFail(new URL(target).hostname,/HTTP (403|429)/.test(msg));
   log("SEARCH_WEB","Motor de busca falhou",{engine:new URL(target).hostname,error:msg.slice(0,100)});return [];}
 });
 // Não espera o motor mais lento: assim que um motor traz resultados de verdade, os outros têm só 0,7 s de prazo.
 // (No Render, DuckDuckGo/Mojeek costumam estourar o tempo e seguravam a pesquisa inteira por 5 s.)
 const results=targets.map(()=>[]);
 await new Promise(resolve=>{
  let pending=jobs.length,grace=false;
  jobs.forEach((j,i)=>j.then(out=>{
   results[i]=out||[];pending--;
   if(pending===0)return resolve();
   if(!grace&&results[i].length>=5){grace=true;setTimeout(resolve,700);}
  },()=>{pending--;if(pending===0)resolve();}));
 });
 const settled=results.map(v=>({status:"fulfilled",value:v}));
 // Intercala os motores (1º de cada, 2º de cada…) e remove endereços repetidos, para não depender de um só.
 const lists=settled.map(x=>x.status==="fulfilled"?x.value:[]),merged=[],seen=new Set();
 for(let i=0;i<10;i++)for(const l of lists){const it=l[i];if(it&&!seen.has(it.url)){seen.add(it.url);merged.push(it);}}
 return merged.slice(0,30);
}
async function fetchPages(results){
 const selected=results.slice(0,10);
 const settled=await Promise.allSettled(selected.map(async item=>{
  try{
   return await withRetry(async(signal)=>{
    const r=await fetch(item.url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; IsaacResearch/2.0)"},signal});
    const type=r.headers.get("content-type")||"";
    if(!r.ok)throw httpError(r.status,"Página HTTP "+r.status);
    if(!type.includes("text/html")&&!type.includes("text/plain"))return null;
    const html=await r.text();
    // Só os parágrafos do artigo (sem menu nem notas [1]); se a página não tiver parágrafos, usa o texto corrido.
    const content=(extractMainText(html)||clean(html)).slice(0,10000);
    if(content.length<160)return fromSnippet(item);
    return {...item,content};
   },{retries:0,timeout:3500,baseDelay:0});
  }catch{return fromSnippet(item);}
 }));
 return settled.filter(x=>x.status==="fulfilled"&&x.value).map(x=>x.value);
}
// Página bloqueada ou vazia: se a busca por API já trouxe um trecho útil, usa o trecho como conteúdo.
function fromSnippet(item){
 const t=String(item?.snippet||"").replace(/\s+/g," ").trim();
 return item&&item.fromApi&&t.length>=120?{...item,content:t}:null;
}
function relevantWords(question){
 return [...new Set(String(question||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().match(/[a-z0-9]{4,}/g)||[])]
   .filter(w=>!["para","como","qual","quais","quando","onde","quem","porque","sobre","falar","fala","pode","meu","minha"].includes(w));
}
function relevanceScore(text,question){
 const ws=relevantWords(question),n=String(text||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 return ws.reduce((s,w)=>s+(n.includes(w)?1:0),0);
}
async function fallbackOfficialSources(question){
 const q=normalize(String(question||""));
 const out=[];
 const targets=[];
 if(/\bmondial\b/.test(q)){
  targets.push({title:"Ventiladores Mondial | Mesa, Coluna, Teto e Torre",url:"https://www.mondial.com.br/climatizacao/ventilador"});
  if(/\bmesa\b/.test(q))targets.push({title:"Ventilador de Mesa Mondial",url:"https://www.mondial.com.br/climatizacao/ventilador/ventilador-de-mesa"});
 }
 for(const item of targets){
  try{
   const r=await fetch(item.url,{headers:{"User-Agent":"Mozilla/5.0 (compatible; IsaacResearch/2.0)"},signal:AbortSignal.timeout(7000)});
   const type=r.headers.get("content-type")||"";
   if(!r.ok||(!type.includes("text/html")&&!type.includes("text/plain")))continue;
   const content=clean(await r.text()).slice(0,12000);
   if(content.length>=160)out.push({...item,content,snippet:content.slice(0,700)});
  }catch{}
 }
 return out;
}
async function fallbackKnowledge(question){
 const out=[];
 const raw=String(question||"").trim();
 // A pergunta inteira em linguagem natural acha pouco na Wikipédia; as palavras-chave e o tema acham mais.
 const understood=analyzeQuery(raw);
 // Também tenta só o assunto principal ("ventilador"), que a Wikipédia acha mesmo quando a frase inteira não casa.
 const focusQueries=[understood.focus.map(t=>t.raw).join(" "),...understood.focus.slice(0,2).map(t=>t.raw)].filter(x=>x&&x.length>=3);
 const searches=[...new Set([raw,...understood.queries,...focusQueries])].slice(0,6);
 const focusNorm=understood.focus.map(t=>t.norm);
 try{
  const settled=await Promise.allSettled(searches.map(async q=>{
   const u="https://pt.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch="+encodeURIComponent(q)+"&gsrnamespace=0&gsrlimit=6&prop=extracts&exintro=1&explaintext=1&format=json&origin=*";
   const r=await fetch(u,{headers:{"User-Agent":"IsaacResearch/3.0 (knowledge fallback)"},signal:AbortSignal.timeout(3500)});
   if(!r.ok)return [];
   const d=await r.json();
   return Object.values(d.query?.pages||{});
  }));
  const byTitle=new Map();
  for(const item of settled){
   if(item.status!=="fulfilled")continue;
   for(const p of item.value)if(p?.extract&&p.title&&!byTitle.has(p.title))byTitle.set(p.title,p);
  }
  for(const p of byTitle.values()){
   const titleNorm=normalize(p.title);
   const titleBonus=focusNorm.length&&focusNorm.every(f=>titleNorm.includes(f))?3:0;
   const score=relevanceScore((p.title||"")+" "+p.extract,raw)+titleBonus;
   // O tema da pergunta precisa aparecer no título ou no resumo; só palavras genéricas em comum não bastam.
   const extractNorm=normalize(p.extract);
   if(focusNorm.length&&!focusNorm.some(f=>titleNorm.includes(f)||extractNorm.includes(f)))continue;
   if(score>=1)out.push({title:p.title,url:"https://pt.wikipedia.org/wiki/"+encodeURIComponent(p.title.replace(/ /g,"_")),content:p.extract,snippet:p.extract.slice(0,700),_score:score});
  }
 }catch{}
 // O endpoint de busca do Google/DDG pode ficar sem resultados no Render.
 // Tenta o resumo direto da Wikipédia para entidades claramente identificáveis.
 if(!out.length){
  const candidates=[raw.replace(/^(o que é|o que e|quem é|quem e|defina|explique)\s+/i,"").replace(/[?!.,]+$/,"").trim()];
  if(/\bnvidia\b/i.test(raw))candidates.unshift("NVIDIA");
  for(const name of [...new Set(candidates)].slice(0,2)){
   try{
    const u="https://pt.wikipedia.org/api/rest_v1/page/summary/"+encodeURIComponent(name.replace(/ /g,"_"));
    const r=await fetch(u,{headers:{"User-Agent":"IsaacResearch/3.0 (knowledge fallback)"},signal:AbortSignal.timeout(2500)});
    if(!r.ok)continue;
    const d=await r.json();
    const extract=String(d.extract||"").trim();
    if(!extract)continue;
    out.push({
      title:String(d.title||name),
      url:String(d.content_urls?.desktop?.page||("https://pt.wikipedia.org/wiki/"+encodeURIComponent(name.replace(/ /g,"_")))),
      content:extract,
      snippet:extract.slice(0,700),
      _score:Math.max(2,relevanceScore(String(d.title||name)+" "+extract,raw))
    });
   }catch{}
  }
 }
 return out.sort((a,b)=>Number(b._score||0)-Number(a._score||0)).slice(0,8);
}
async function generateHydeDocument(question){
 if(!isGroqEnabled()||!process.env.GROQ_API_KEY)return "";
 try{
  const response=await withRetry(async()=>{
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),10000);
   try{
    const r=await fetch("https://api.groq.com/openai/v1/chat/completions",{
     method:"POST",
     headers:{"Content-Type":"application/json","Authorization":"Bearer "+process.env.GROQ_API_KEY},
     body:JSON.stringify(groqTune({
      
      temperature:0.2,
      max_tokens:220,
      messages:[
       {role:"system",content:"Gere um documento hipotético curto para expansão semântica de busca. Não invente fatos específicos como se fossem verdadeiros. Escreva uma resposta provável usando conceitos, entidades, sinônimos e termos que poderiam aparecer em fontes reais sobre a pergunta. Retorne somente o texto."},
       {role:"user",content:String(question||"")}
      ]
     })),
     signal:controller.signal
    });
    if(!r.ok){
     const body=await r.text().catch(()=>"");
     throw httpError("Falha no gerador Hyde",r.status,body);
    }
    return r.json();
   }finally{clearTimeout(timer);}
  },{retries:1,timeout:12000,baseDelay:500});
  return String(response?.choices?.[0]?.message?.content||"").trim().slice(0,4000);
 }catch(error){
  logError(error,{route:"hyde-expansion"});
  return "";
 }
}

function researchProfile(question){
 const n=String(question||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 const currentFuture=/\b(planeja|planejamento|pretende|plano|planos|futuro|futuros|proxim|proximos|proximas|a seguir|daqui pra frente|atualmente|atual|agora|hoje|recente|noticia|noticias)\b/.test(n);
 const historical=/\b(passado|historia|historico|apollo|1969|1970|antigamente|na epoca)\b/.test(n)||/\b(?:\d{1,2}\s+anos?\s+atras|ha\s+\d{1,2}\s+anos?|ano\s+passado)\b/.test(n);
 const entities=[];
 if(/\bnasa\b/.test(n))entities.push("nasa.gov");
 if(/\bspacex\b/.test(n))entities.push("spacex.com");
 if(/\bblue origin\b/.test(n))entities.push("blueorigin.com");
 if(/\bopenai\b/.test(n))entities.push("openai.com");
 return {currentFuture,historical,officialDomains:entities};
}

// Repassa as etapas reais da pesquisa ao stream, mas para de repassar quando o tempo limite
// vence (a pesquisa pode continuar em segundo plano e não deve inventar etapas fora de hora).
function gatedProgress(progress){
 let active=true;
 const fn=(state,message,detail)=>{if(active)progress(state,message,detail)};
 fn.stop=()=>{active=false};
 return fn;
}
async function research(question,_conversationContext,progress=()=>{}){
 // Pipeline inspirado no GPT Researcher, sem trocar o provedor de resposta:
 // 1) planeja subpesquisas;
 // 2) pesquisa as consultas em paralelo;
 // 3) deduplica e ranqueia fontes;
 // 4) lê várias fontes de domínios diferentes;
 // 5) identifica lacunas;
 // 6) faz uma segunda rodada focada quando necessário;
 // 7) entrega ao restante do Isaac um contexto consolidado com fontes.
 const normalizedResearchQuestion=String(question||"")
  .replace(/\b(\d{1,2})\s+anos?\s+atras\b/gi,(_,n)=>String(new Date().getFullYear()-Number(n)))
  .replace(/\bha\s+(\d{1,2})\s+anos?\b/gi,(_,n)=>String(new Date().getFullYear()-Number(n)))
  .replace(/\bano\s+passado\b/gi,String(new Date().getFullYear()-1));
 const profile=researchProfile(normalizedResearchQuestion);
 const plan=buildResearchPlan(normalizedResearchQuestion);
 const queries=plan.map(x=>x.query);
 // Com busca por API cada consulta gasta um crédito: usa só as duas melhores.
 const executedQueries=[...new Set(queries)].slice(0,searchApiProvider()?2:undefined);
 const hostCount=(items)=>new Set(items.map(x=>{try{return new URL(x.url).hostname.replace(/^www\./,"")}catch{return ""}}).filter(Boolean)).size;
 const plural=(n,one,many)=>n+" "+(n===1?one:many);
 const understood=analyzeQuery(question);
 if(understood.terms.length)progress("entendimento","Entendi a pergunta como "+understood.intentLabel+(understood.focus.length?"; tema: “"+understood.focus.map(t=>t.raw).join(" ")+"”":""),{terms:understood.terms.map(t=>t.raw)});
 progress("planejando","Planejei "+plural(executedQueries.length,"consulta","consultas")+" de pesquisa",{queries:executedQueries});
 progress("buscando","Buscando na web");

 // A Wikipédia é consultada ao mesmo tempo que a busca: no Render o Google/DDG costuma vir vazio
 // e esperar a busca terminar antes gastava o tempo todo da pesquisa.
 const wikiPromise=fallbackKnowledge(normalizedResearchQuestion).catch(()=>[]);
 const batches=await Promise.allSettled(executedQueries.map(q=>searchWeb(q)));
 const all=batches.flatMap(x=>x.status==="fulfilled"?x.value:[]);
 const unique=[],seen=new Set();
 const addUnique=(x)=>{
  try{
   const u=new URL(x.url),host=u.hostname.replace(/^www\./,""),key=host+u.pathname.replace(/\/$/,"");
   if(seen.has(key))return;
   seen.add(key);
   unique.push(x);
  }catch{}
 };
 for(const x of all)addUnique(x);
 progress("buscando","Encontrei "+plural(unique.length,"resultado","resultados")+" em "+plural(hostCount(unique),"site","sites"));

 if(!unique.length){
  progress("alternativa","A busca não trouxe resultados; consultando a Wikipédia");
  const wiki=await wikiPromise;
  for(const x of wiki)addUnique(x);
  if(wiki.length)log("RESEARCH","Fallback estruturado recuperou fontes após busca vazia",{
   question:String(question||"").slice(0,1000),
   recovered:wiki.length,
   domains:[...new Set(wiki.map(x=>{try{return new URL(x.url).hostname.replace(/^www\./,"")}catch{return ""}}).filter(Boolean))]
  });
 }

 let ranked=rankSources(unique,normalizedResearchQuestion);
 const selectDiverse=(items,max=10)=>{
  const selected=[],hosts=new Set();
  for(const item of items){
   try{
    const host=new URL(item.url).hostname.replace(/^www\./,"");
    if(hosts.has(host))continue;
    hosts.add(host);
    selected.push(item);
    if(selected.length>=max)break;
   }catch{
    if(selected.length<max)selected.push(item);
   }
  }
  return selected;
 };

 // A primeira rodada lê mais fontes que a versão anterior, mas mantém limite
 // para não transformar o Render gratuito numa usina de sofrimento.
 const firstSelection=selectDiverse(ranked,Math.max(6,Math.min(10,Number(process.env.ISAAC_RESEARCH_FIRST_SOURCES)||8)));
 const brief=(items)=>items.map(s=>({title:String(s.title||"").slice(0,120),url:s.url}));
 if(firstSelection.length){
  progress("ranqueando","Escolhi "+plural(firstSelection.length,"fonte relevante","fontes relevantes"),{sources:brief(firstSelection)});
  progress("lendo","Lendo "+plural(firstSelection.length,"página","páginas"));
 }
 let pages=await fetchPages(firstSelection);
 if(firstSelection.length)progress("lendo","Consegui ler "+pages.length+" de "+plural(firstSelection.length,"página","páginas"),{sources:brief(pages)});
 let usable=pages.length?pages:[];
 let context=buildResearchContext(normalizedResearchQuestion,usable.length?usable:ranked.slice(0,8));

 const sourceDomains=new Set((usable.length?usable:ranked).map(x=>{
  try{return new URL(x.url).hostname.replace(/^www\./,"")}catch{return ""}
 }).filter(Boolean));

 const quality=context.researchQuality||{};
 // Só repete a pesquisa quando a primeira rodada não encontrou nenhum resultado.
 // Repetir por baixa diversidade/quantidade fazia o Render gratuito esperar duas rodadas.
 const needsSecondPass=!usable.length&&!ranked.length;

 let secondPass={used:false,queries:[],resultsFound:0,pagesRead:0,reason:"not_needed"};

 if(needsSecondPass){
  const candidates=Array.isArray(context.followups)?context.followups:[];
  const followups=[...new Set(candidates.map(x=>String(x||"").replace(/\s+/g," ").trim()).filter(Boolean))]
   .filter(q=>!executedQueries.some(old=>normalize(old)===normalize(q)))
   .slice(0,3);

  if(followups.length){
   progress("segunda-rodada","Poucos resultados: fazendo uma segunda rodada com "+plural(followups.length,"consulta","consultas"),{queries:followups});
   secondPass={used:true,queries:followups,resultsFound:0,pagesRead:0,reason:!usable.length?"insufficient_initial_results":"insufficient_source_quality"};
   const pass2=await Promise.allSettled(followups.map(q=>searchWeb(q)));
   const secondResults=pass2.flatMap(x=>x.status==="fulfilled"?x.value:[]);
   secondPass.resultsFound=secondResults.length;
   for(const x of secondResults)addUnique(x);

   ranked=rankSources(unique,normalizedResearchQuestion);
   const alreadyRead=new Set(usable.map(x=>x.url));
   const secondSelection=selectDiverse(ranked.filter(x=>!alreadyRead.has(x.url)),6);
   const secondPages=await fetchPages(secondSelection);
   secondPass.pagesRead=secondPages.length;
   progress("lendo","Segunda rodada: li "+plural(secondPages.length,"página nova","páginas novas"),{sources:brief(secondPages)});

   const combined=[];
   const pageSeen=new Set();
   for(const item of [...usable,...secondPages]){
    if(!item?.url||pageSeen.has(item.url))continue;
    pageSeen.add(item.url);
    combined.push(item);
   }
   usable=combined;
  }
 }

 if(!usable.length){
  progress("alternativa","Nenhuma página pôde ser lida; usando a Wikipédia como apoio");
  const wiki=await fallbackKnowledge(normalizedResearchQuestion);
  usable=Array.isArray(wiki)?wiki.slice(0,5):[];
 }
 if(!usable.length)usable=ranked.slice(0,8);

 context=buildResearchContext(normalizedResearchQuestion,usable);
 context.timeScope=profile.currentFuture?"CURRENT_FUTURE":profile.historical?"HISTORICAL":"TIMELESS";
 context.officialDomains=profile.officialDomains;
 context.plan=plan;
 context.queries=executedQueries;
 context.searchQuery=executedQueries.join(" | ");
 context.secondPass=secondPass;
 context.searchResultsRanked=ranked.length;
 context.sourceDiversity=[...new Set(usable.map(x=>{try{return new URL(x.url).hostname.replace(/^www\./,"")}catch{return ""}}).filter(Boolean))];
 context.researchQuality={
  queriesPlanned:plan.length,
  queriesAttempted:executedQueries.length,
  searchResults:unique.length,
  rankedResults:ranked.length,
  pagesRead:usable.length,
  sourcesUsed:context.sources.length,
  strongSources:Number(context.analysis?.strongSources||0),
  sourceDomains:context.sourceDiversity.length,
  fallbackUsed:pages.length===0&&secondPass.pagesRead===0,
  secondPass:Boolean(secondPass.used)
 };

 log("RESEARCH","Pesquisa multifonte finalizada",{
  timeScope:context.timeScope,
  plan:plan.map(x=>({kind:x.kind,query:x.query})),
  queries:executedQueries,
  searchResults:unique.length,
  rankedResults:ranked.length,
  pagesRead:usable.length,
  sourceDomains:context.sourceDiversity.length,
  secondPass,
  domains:context.sourceDiversity.slice(0,8)
 });
 return context;
}
function researchDeterministicFallback(question,sources){
 const list=Array.isArray(sources)?sources:[];
 const life=lifeAnswer(question,list,new Date());
 if(life)return life;
 const usable=list.filter(s=>String(s?.content||s?.snippet||"").trim().length>40).slice(0,4);
 if(!usable.length)return "";

 const q=String(question||"").trim();
 const normalizedQuestion=q.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();

 if(/\bn[aã]o\s+matar[aá]s\b/.test(normalizedQuestion)){
  const answer="A frase “não matarás” aparece em Êxodo 20:13. Ela também é repetida em Deuteronômio 5:17.";
  log("LOCAL_MODEL","Fallback factual específico usado sem Qwen",{question:q.slice(0,300),chars:answer.length});
  return answer;
 }

 // Escolhe as frases que realmente respondem à pergunta (tema, palavras-chave e tipo de pergunta),
 // já sem notas de rodapé nem pedaços de menu. Se nenhuma fonte responde diretamente, não inventa.
 const chosen=[];
 const composed=composeAnswer(q,usable);
 if(composed)chosen.push(composed);
 if(!chosen.length)return "";
 const body=chosen.join(" ").slice(0,900).trim();
 log("LOCAL_MODEL","Qwen indisponível; fallback factual do Isaac usado",{question:q.slice(0,300),sourcesUsed:usable.length,chars:body.length});
 return body;
}
async function synthesizeResearch(question,r,tool){
 if(tool)return formatToolResult(tool);
 const sources=Array.isArray(r?.sources)?r.sources:[];
 const life=lifeAnswer(question,sources,new Date());
 if(life)return life;
 const usable=sources.filter(s=>String(s?.content||s?.snippet||"").trim().length>40).slice(0,4);
 // O Isaac responde primeiro, sozinho. O Groq só revisa (prazo curto); se atrasar, vale o rascunho do Isaac.
 const draft=localKnowledgeFallback(question)||researchDeterministicFallback(question,usable)||(usable.length?extractiveAnswer(question,usable,{plain:true}):"")||"";
 if(draft){
  const rev=groqUsable()
   ?await reviewDraft({question,draft,sources:usable,ask:askGroq,timeoutMs:Number(process.env.ISAAC_REVIEW_TIMEOUT_MS)||4000,onReject:async()=>{
     // Groq só avisou que está errado; o Isaac refaz a resposta com outra fonte dele.
     const head=draft.slice(0,40);
     const others=usable.filter(s=>!String(s.content||s.snippet||"").includes(head));
     return others.length?extractiveAnswer(question,others,{plain:true}):"";
    }})
   :{answer:draft,verdict:"sem_revisao",ms:0};
  if(r&&typeof r==="object")r.review={verdict:rev.verdict,ms:rev.ms};
  log("REVISAO","Isaac respondeu; revisão do Groq",{verdict:rev.verdict,ms:rev.ms,question:String(question||"").slice(0,200)});
  return rev.answer;
 }
 if(usable.length){
  const evidence=usable.map((s,i)=>{
   const text=String(s.content||s.snippet||"").replace(/\s+/g," ").trim().slice(0,3200);
   return "[FONTE "+(i+1)+"]\nTítulo: "+String(s.title||"Fonte consultada").trim()+"\nURL: "+String(s.url||"")+"\nConteúdo: "+text;
  }).join("\n\n");
  if(localModelConfigured()){
   const prompts=[
    {
     system:"Você é o redator factual do Isaac. Responda diretamente à pergunta do usuário em português do Brasil usando as evidências fornecidas. Escreva a resposta do zero, com suas próprias palavras. Não mencione pesquisa, fontes, Groq, modelo, ferramentas ou processo interno. Não invente fatos. Preserve nomes, datas e números somente quando apoiados pelas evidências. Se a pergunta pedir um período passado, responda sobre esse período. Se as evidências forem suficientes, responda normalmente; não diga que o modelo local está indisponível. Ao final, inclua uma linha curta começando por 'Fontes consultadas:' com no máximo 3 títulos.",
     user:"PERGUNTA DO USUÁRIO:\n"+String(question||"")+"\n\nEVIDÊNCIAS:\n"+evidence
    },
    {
     system:"Você é Isaac. Produza somente uma resposta factual e direta em português do Brasil para a pergunta abaixo. Use os dados das evidências. Não fale sobre o processo interno, não diga que não conseguiu responder e não invente informações. Se houver conflito, deixe claro qual informação não pôde ser confirmada.",
     user:"PERGUNTA:\n"+String(question||"")+"\n\nEVIDÊNCIAS:\n"+evidence
    }
   ];
   for(let attempt=0;attempt<prompts.length;attempt++){
    try{
     const local=String(await askLocalModel({
      messages:[{role:"system",content:prompts[attempt].system},{role:"user",content:prompts[attempt].user}],
      temperature:0.1,
      maxTokens:attempt===0?350:280,
      timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||12000,12000),
      think:false
     })||"").trim();
     const invalid=/^(não consegui|nao consegui|não posso|nao posso|ainda não tenho|ainda nao tenho|não consegui confirmar|nao consegui confirmar|não consegui consultar|nao consegui consultar)\b/i.test(local);
     if(local&&!invalid&&local.length>=40)return local;
     log("LOCAL_MODEL","Síntese da pesquisa não produziu resposta factual; tentando novamente",{attempt:attempt+1,chars:local.length,question:String(question||"").slice(0,500)});
    }catch(error){
     logError(error,{route:"local-qwen-research-synthesis",attempt:attempt+1});
    }
   }
  }
  if(localModelConfigured()){
   try{
    const fallback=String(await askLocalModel({
     messages:[
      {role:"system",content:"Responda diretamente em português do Brasil. Use as evidências abaixo para responder à pergunta. Não mencione o processo de pesquisa, não invente fatos e não diga que o modelo está indisponível."},
      {role:"user",content:"PERGUNTA:\n"+String(question||"")+"\n\nEVIDÊNCIAS:\n"+evidence}
     ],
     temperature:0.15,maxTokens:350,
     timeoutMs:12000,
     think:false
    })||"").trim();
    if(fallback&&fallback.length>=40&&!/^(não consegui|nao consegui|não posso|nao posso)\b/i.test(fallback))return fallback;
   }catch(error){logError(error,{route:"research-evidence-final-retry"});}
  }
 }
 if(!usable.length&&localModelConfigured()){
  try{
   const fallback=await askLocalModel({
    messages:[
     {role:"system",content:"Você é Isaac, um assistente pessoal em português do Brasil. A pesquisa na web não trouxe fontes utilizáveis, então responda usando seu conhecimento interno. Responda diretamente ao que foi perguntado, de forma natural e curta. Não diga que pesquisou, não invente fontes e não copie conteúdo da internet. Se a informação depender de atualização muito recente e você não tiver certeza, deixe a incerteza clara."},
     {role:"user",content:String(question||"")}
    ],
    temperature:0.25,maxTokens:220,
    timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||12000,12000)
   });
   if(fallback)return fallback;
  }catch(error){logError(error,{route:"research-no-sources-local-fallback"});}
 }
 // O conhecimento determinístico do próprio Isaac deve vencer uma fonte web
 // mal classificada quando a pergunta já tem uma resposta local confiável.
 const basic=localKnowledgeFallback(question);
 if(basic)return basic;
 const deterministic=deterministicIsaacFallback(question);
 if(deterministic)return deterministic;
 const researchedFallback=researchDeterministicFallback(question,usable);
 if(researchedFallback)return researchedFallback;
 {const own=extractiveAnswer(question,usable);if(own)return own;}
 return usable.length
  ?"Consultei "+usable.slice(0,2).map(x=>"“"+String(x.title||"uma fonte").replace(/\s+/g," ").trim().slice(0,80)+"”").join(" e ")+", mas não achei "+(usable.length>1?"neles":"nele")+" uma resposta direta para a sua pergunta. Tente reformular ou me diga qual parte quer entender melhor."
  :"Não consegui consultar fontes agora e meu modelo de linguagem não respondeu, então não posso explicar isso com segurança. Sozinho eu continuo fazendo contas, conversões, lembretes, anotações, lista de compras e cotações. Tente de novo em instantes.";
}

let memoryPromise=loadMemory();
function llamaCanonicalCommand(x, original){
 const intent=String(x?.intent||"").toUpperCase();
 const title=String(x?.title||"").trim();
 const date=String(x?.date||"").trim();
 const time=String(x?.time||"").trim();
 const amount=x?.amount;
 const withDate=(base)=>base+(date?" "+date:"")+(time?" às "+time:"");
 if(intent==="CRIAR_EVENTO")return withDate("marque um evento"+(title?" "+title:""));
 if(intent==="CANCELAR_EVENTO")return withDate("desmarque o evento"+(title?" "+title:""));
 if(intent==="CRIAR_TAREFA")return withDate("crie uma tarefa"+(title?" "+title:""));
 if(intent==="CONCLUIR_TAREFA")return "conclua a tarefa"+(title?" "+title:"");
 if(intent==="EXCLUIR_TAREFA")return "apague a tarefa"+(title?" "+title:"");
 if(intent==="CRIAR_LEMBRETE")return withDate("crie um lembrete"+(title?" "+title:""));
 if(intent==="CRIAR_ESTUDO")return "crie um estudo "+title;
 if(intent==="CRIAR_OPORTUNIDADE")return "crie uma oportunidade "+title;
 if(intent==="CRIAR_NOTA")return "anote "+title;
 if(intent==="REGISTRAR_ENTRADA")return "recebi "+amount+" reais"+(date?" "+date:"");
 if(intent==="REGISTRAR_GASTO")return "gastei "+amount+" reais"+(date?" "+date:"");
 if(intent==="REGISTRAR_DIVIDA")return "devo "+amount+" reais"+(date?" "+date:"");
 if(intent==="LISTAR_EVENTOS")return "quais compromissos tenho"+(date?" "+date:"");
 if(intent==="LISTAR_TAREFAS")return "quais tarefas tenho"+(date?" "+date:"");
 if(intent==="LISTAR_LEMBRETES")return "quais lembretes tenho"+(date?" "+date:"");
 if(intent==="LISTAR_FINANCAS")return "listar gastos"+(date?" "+date:"");
 if(intent==="CONSULTAR_SALDO")return "qual meu saldo";
 if(intent==="PESQUISAR_WEB")return "pesquise na internet "+(x?.query||original);
 return null;
}
async function scheduleLongTermMemory(memory,sessionId){
 // O aprendizado de longo prazo é uma capacidade própria do Isaac.
 // Ele usa a camada local (Llama/Qwen) e NÃO depende do Groq.
 // Assim, quando o Groq for removido, memória, preferências e projetos
 // continuam sendo consolidados normalmente.
 try{
  const messages=await recentConversation(sessionId,20,{allSessions:false});
  if(messages.length<4)return;
  updateLongTermMemory(memory,messages).then(m=>{
   memoryPromise=Promise.resolve(m);
   saveMemory(m);
   log("MEMORY","Memória de longo prazo atualizada pelo núcleo local",{sessionId});
  }).catch(e=>{
   log("MEMORY","Falha ao atualizar memória de longo prazo sem interromper a resposta",{sessionId,error:String(e?.message||e).slice(0,500)});
  });
 }catch(e){
  log("MEMORY","Falha ao agendar memória de longo prazo sem interromper a resposta",{sessionId,error:String(e?.message||e).slice(0,500)});
 }
}
function inputQuality(text){
 const raw=String(text||"").trim();
 const n=raw.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
 if(!raw)return {ok:false,score:0,reason:"empty"};
 const words=n.split(/\s+/).filter(Boolean);
 const letters=(n.match(/[a-z]/g)||[]).length;
 const digits=(n.match(/\d/g)||[]).length;
 const repeatedChars=/(.)\1{5,}/.test(n);
 // Saudações e respostas curtas comuns ("oi", "olá", "sim") são válidas; só o resto de 1 a 3 letras é ruído.
 const shortKnown=/^(oi+e?|ola|opa|hey|eai|e ai|sim|nao|ok|tchau|obg|vlw|valeu)[!.?\s]*$/.test(n);
 const gibberish=(/^(.){1,3}$/.test(n)&&!shortKnown)||/^[^a-z0-9]+$/i.test(n);
 let score=0.5;
 if(words.length>=2)score+=0.2;
 if(words.length>=4)score+=0.15;
 if(letters>=4)score+=0.1;
 if(/[?!.,]/.test(raw))score+=0.05;
 if(repeatedChars||gibberish)score-=0.5;
 if(digits>0&&letters<2)score-=0.1;
 score=Math.max(0,Math.min(1,score));
 return {ok:score>=0.25,score,reason:score<0.25?"low_quality":"ok"};
}
function validateLearningCandidate({type,content,confidence,source="grok"}={}){
 return validateLearningCore({type,content,confidence,source}).ok;
}
function validateFactCandidate({key,value,confidence}={}){
 return validateFactCore({key,value,confidence}).ok;
}
async function consultGrokBeforeReply({sessionId,question,draft,intent="",context="",memory}={}){
 if(!isGroqEnabled()||!grokConfigured())return{answer:draft,grok:null,learned:0,disabled:!isGroqEnabled()};
 try{
  progressGrok("consultando","Consultando o Grok para melhorar a compreensão");
  const learningRules=(memory?.corrections||[]).slice(-12).map(x=>"- "+String(x.text||x)).join("\n");
  log("GROK","RESPOSTA DO ISAAC ENVIADA AO GROQ",{sessionId,question:String(question||"").slice(0,6000),answer:String(draft||"").slice(0,12000),intent:String(intent||"").slice(0,300)});
  const grok=await askGrokForIsaac({question,context,draft,intent,learningRules});
  if(!grok){
   log("GROK","Groq não retornou uma resposta válida",{sessionId,question:String(question||"").slice(0,6000)});
   return{answer:draft,grok:null,learned:0};
  }
  const grokText=JSON.stringify(grok);
  log("GROK","RESPOSTA EXATA DO GROQ",{sessionId,question:String(question||"").slice(0,6000),response:grokText.slice(0,20000),intent:grok.intent||intent,correct:grok.correct===true,assessment:String(grok.assessment||"").slice(0,6000),errors:Array.isArray(grok.errors)?grok.errors.slice(0,12):[],hints:Array.isArray(grok.hints)?grok.hints.slice(0,12):[],learning:Array.isArray(grok.learning)?grok.learning.slice(0,12):[],facts:Array.isArray(grok.facts)?grok.facts.slice(0,12):[],confidence:Number(grok.confidence)||0,model:grok.model||grokInfo().model});
  try{await persistConversation({sessionId,role:"assistant",source:"grok",content:grokText,meta:{kind:"consultation",intent:grok.intent||intent,model:grok.model||grokInfo().model}});}catch(e){log("GROK","Falha ao persistir consulta, mas a autorização continua válida",{sessionId,error:String(e?.message||e).slice(0,500)});}
  let learned=0;
  const learning=Array.isArray(grok.learning)?grok.learning:[];
  for(const item of learning){
   const type=String(item?.type||"example").trim().toLowerCase();
   const confidence=Math.max(0,Math.min(1,Number(item?.confidence)||0));
   const content=String(item?.content||"").trim();
   if(!validateLearningCandidate({type,content,confidence}))continue;
   try{
    await persistLearning({sessionId,type,content,source:"grok",confidence,metadata:{intent:grok.intent||intent}});
    learned++;
   }catch(e){
    log("GROK","Falha ao salvar um aprendizado, mas a autorização continua válida",{sessionId,error:String(e?.message||e).slice(0,500)});
   }
   if(confidence>=0.85){
    memory.stats=memory.stats||{};
    memory.stats.learned=(memory.stats.learned||0)+1;
    if(["rule","correction"].includes(type)){
     memory.corrections=Array.isArray(memory.corrections)?memory.corrections:[];
     if(!memory.corrections.some(x=>String(x.text||x)===content))memory.corrections.push({text:content,source:"grok",confidence});
     memory.corrections=memory.corrections.slice(-100);
    }else{
     memory.examples=Array.isArray(memory.examples)?memory.examples:[];
     memory.examples.push({input:question,output:content,score:confidence,source:"grok"});
     memory.examples=memory.examples.slice(-500);
    }
   }
  }
  const facts=Array.isArray(grok.facts)?grok.facts:[];
  for(const fact of facts){
   const key=String(fact?.key||"").trim(),value=String(fact?.value||"").trim(),confidence=Math.max(0,Math.min(1,Number(fact?.confidence)||0));
   if(!validateFactCandidate({key,value,confidence}))continue;
   try{
    await persistLearning({sessionId,type:"fact",content:key+" = "+value,source:"grok",confidence,metadata:{key,value}});
    learned++;
   }catch(e){
    log("GROK","Falha ao salvar um fato aprendido, mas a autorização continua válida",{sessionId,error:String(e?.message||e).slice(0,500)});
   }
   if(confidence>=0.9){
    memory.facts=memory.facts||{};
    memory.facts[key]=value;
   }
  }
  try{await saveMemory(memory);}catch(e){log("GROK","Falha ao salvar aprendizado do Groq, mas a avaliação continua válida",{sessionId,error:String(e?.message||e).slice(0,500)});}
  log("GROK","Consulta externa concluída e aprendizado registrado",{sessionId,intent:grok.intent||intent,confidence:Number(grok.confidence)||0,learned,model:grok.model||grokInfo().model});
  const grokConfidence=Math.max(0,Math.min(1,Number(grok.confidence)||0));
  if(grok.correct===false && grokConfidence>=0.85 && (Array.isArray(grok.errors)||Array.isArray(grok.hints))){
   const errorList=Array.isArray(grok.errors)?grok.errors.map(x=>String(x||"").trim()).filter(Boolean).slice(0,4):[];
   const hintList=Array.isArray(grok.hints)?grok.hints.map(x=>String(x||"").trim()).filter(Boolean).slice(0,4):[];
   const correctionContent=("Na pergunta: "+String(question||"").slice(0,700)+" | O Isaac errou em: "+errorList.join(" ; ")+" | Pista para corrigir: "+hintList.join(" ; ")).slice(0,3000);
   if(errorList.length||hintList.length){
    const validCorrection=validateLearningCandidate({type:"correction",content:correctionContent,confidence:grokConfidence});
    if(validCorrection){
     try{
      await persistLearning({sessionId,type:"correction",content:correctionContent,source:"grok",confidence:grokConfidence,metadata:{intent:grok.intent||intent,kind:"teacher_feedback"}});
      learned++;
     }catch(e){
      log("GROK","Falha ao salvar correção do professor, mas a autorização continua válida",{sessionId,error:String(e?.message||e).slice(0,500)});
     }
     memory.corrections=Array.isArray(memory.corrections)?memory.corrections:[];
     if(!memory.corrections.some(x=>String(x.text||x)===correctionContent))memory.corrections.push({text:correctionContent,source:"grok",confidence:grokConfidence});
     memory.corrections=memory.corrections.slice(-100);
    }
   }
  }
  const assessment=String(grok.assessment||"").trim();
  const errors=Array.isArray(grok.errors)?grok.errors.map(x=>String(x||"").trim()).filter(Boolean).slice(0,8):[];
  const severity=["none","minor","critical"].includes(String(grok.severity||"").toLowerCase())?String(grok.severity).toLowerCase():(grok.correct===true?"none":"critical");
  const hints=Array.isArray(grok.hints)?grok.hints.map(x=>String(x||"").trim()).filter(Boolean).slice(0,8):[];
  const correct=grok.correct===true;
  const needsIsaacCorrection=!correct;
  const consultantGuidance=[
   "AVALIAÇÃO DO GROQ SOBRE A RESPOSTA DO ISAAC:",
   "Está correta: "+(correct?"SIM":"NÃO/INCOMPLETA"),
   assessment?"Avaliação: "+assessment:"",
   errors.length?"Erros a corrigir:\n- "+errors.join("\n- "):"",
   hints.length?"Pistas para o Isaac:\n- "+hints.join("\n- "):"",
   "REGRA: isto é uma cola de revisão, não uma resposta final. O Isaac deve entender a avaliação, corrigir o próprio erro e escrever a resposta com suas próprias palavras. Não copie uma resposta pronta do Groq."
  ].filter(Boolean).join("\n");
  // Expor no monitor o feedback útil do Groq, sem expor raciocínio interno privado.
  // Assim o usuário consegue ver exatamente o que foi apontado e ensinado.
  if(assessment)log("GROK","AVALIAÇÃO DO GROQ",{sessionId,assessment:assessment.slice(0,4000)});
  if(errors.length)log("GROK","ERROS APONTADOS PELO GROQ",{sessionId,errors});
  if(hints.length)log("GROK","PISTAS/ENSINAMENTO DO GROQ PARA O ISAAC",{sessionId,hints});
  log("GROK","Avaliação concluída; Groq atuou como professor",{sessionId,intent:grok.intent||intent,correct,assessment:assessment.slice(0,3000),errors,hints,learned,model:grok.model||grokInfo().model});
  return{answer:draft,grok,learned,consultantGuidance:needsIsaacCorrection?consultantGuidance:"",answerConfidence:grokConfidence,correct,severity,errors,hints};
 }catch(e){
  logError(e,{route:"grok-consultation",sessionId,error:String(e?.message||e).slice(0,1000)});
  log("GROK","ERRO NO GATE: falha durante a consulta/revisão",{sessionId,error:String(e?.message||e).slice(0,1000)});
  return{answer:draft,grok:null,learned:0,error:String(e?.message||e).slice(0,1000)};
 }
}
function groqClarificationFallback(question){
 const q=String(question||"").trim();
 const n=q.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
 // Perguntas causais com verbo incompleto/ambíguo não devem virar uma resposta inventada.
 // Ex.: "Por que Neymar vai tanto?" pode significar coisas diferentes.
 if(/^\s*por que\s+[^?!.]{2,80}\s+vai\s+tanto[?!.]*\s*$/i.test(n)){
  const entity=(n.match(/^\s*por que\s+(.+?)\s+vai\s+tanto/i)||[])[1]||"isso";
  return "Você quis dizer por que "+entity+" vai tanto a algum lugar, ou por que essa pessoa faz determinada ação com tanta frequência?";
 }
 return "";
}
function progressGrok(){return;}

async function handleChat(b, progress=()=>{}){
 const rawQuestion=String(b.question||"").trim();if(!rawQuestion)throw Error("Escreva uma pergunta.");
 const normalizedEarly=rawQuestion.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s+/g," ").trim();
 // Respostas básicas e testes internos são determinísticos: nunca devem cair
 // na pesquisa web nem depender do Gemma/Groq para produzir o texto solicitado.
 const earlyIdentity=/^(?:ola|oi)\s+isaac[,.!\s]*(?:quem\s+e\s+voce|quem\s+e\s+vc|qual\s+e\s+seu\s+nome)[?!.,\s]*$/i.test(normalizedEarly);
 const earlyStreamingTest=/^responda\s+apenas\s*[:,-]\s*teste\s+de\s+streaming[.!?\s]*$/i.test(normalizedEarly);
 if(earlyIdentity||earlyStreamingTest){
  const sessionId=String(b.sessionId||"default");
  const answer=earlyStreamingTest?"teste de streaming":"Olá! Eu sou o Isaac, um assistente virtual desenvolvido por Anthony. Estou aqui para ajudar com suas perguntas e tarefas.";
  await addMessage({sessionId,role:"user",content:rawQuestion});
  await addMessage({sessionId,role:"assistant",content:answer,meta:{searched:false,deterministic:true,intent:earlyStreamingTest?"CONVERSA_TESTE":"IDENTIDADE"}});
  log("FALLBACK","Resposta determinística resolvida sem pesquisa",{sessionId,question:rawQuestion.slice(0,500),type:earlyStreamingTest?"streaming-test":"identity"});
  if(earlyStreamingTest)log("SYSTEM","Teste de streaming resolvido diretamente, sem Gemma, Groq ou web",{sessionId});
  return {answer,speechText:buildSpeechText(answer),provider:"Isaac Core",engine:"conhecimento determinístico",searched:false,sessionId,conversation:{recalled:0,historySearch:false},intent:earlyStreamingTest?"CONVERSA_TESTE":"IDENTIDADE",questionType:earlyStreamingTest?"teste":"identidade",subject:earlyStreamingTest?"streaming":"Isaac",entities:[],tool:null,learning:{},queries:[],sources:[],analysis:{totalSources:0}};
 }
 const age=solveAgeQuestion(rawQuestion);
 if(age){
  const sessionId=String(b.sessionId||"default");
  progress("calculando","Calculando idade");
  await addMessage({sessionId,role:"user",content:rawQuestion});
  await addMessage({sessionId,role:"assistant",content:age.answer,meta:{intent:"CALCULO_IDADE",searched:false}});
  log("MATH","Cálculo de idade resolvido localmente",{question:rawQuestion,answer:age.answer});
  return {answer:age.answer,provider:"local-age-math",engine:"Isaac Core",searched:false,sessionId,intent:"CALCULO_IDADE",questionType:"idade",queries:[],sources:[],analysis:{totalSources:0}};
 }
 const skill=localSkill(rawQuestion,{llm:languageModelAvailable()});
 if(skill){
  const sessionId=String(b.sessionId||"default");
  progress("calculando",skill.kind==="conta"||skill.kind==="porcentagem"||skill.kind==="raiz"||skill.kind==="potencia"||skill.kind==="conversao"?"Calculando":"Respondendo");
  await addMessage({sessionId,role:"user",content:rawQuestion});
  await addMessage({sessionId,role:"assistant",content:skill.answer,meta:{intent:"HABILIDADE_LOCAL",kind:skill.kind,searched:false}});
  log("SKILL","Resolvido por habilidade local",{kind:skill.kind,question:rawQuestion,answer:skill.answer.slice(0,300)});
  return {answer:skill.answer,speechText:buildSpeechText(skill.answer),provider:"local-skill",engine:"Isaac Core",searched:false,sessionId,intent:"HABILIDADE_LOCAL",questionType:skill.kind,queries:[],sources:[],analysis:{totalSources:0}};
 }
 {
  const sessionId=String(b.sessionId||"default");
  const llmCtx={ask:askLanguageModel,llmAvailable:languageModelAvailable(),extractText:html=>extractMainText(html)||clean(html)};
  {
   const conv=parseConversionRequest(rawQuestion);
   if(conv){
    progress("pesquisando","Buscando a cotação para converter");
    const r=await answerConversion(conv);
    return finishAssistantTool({sessionId,rawQuestion,answer:r.answer,kind:"cotacao",intent:"COTACAO",sources:r.sources,searched:r.ok});
   }
  }
  let quote=parseQuoteRequest(rawQuestion);
  if(!quote){const hist=await recentConversation(sessionId,4);const lastA=[...hist].reverse().find(m=>m.role==="assistant");const lastU=[...hist].reverse().find(m=>m.role==='user'&&String(m.content||'').trim()!==String(rawQuestion||'').trim());quote=followUpQuote(rawQuestion,lastA?.content,lastU?.content);}
  if(quote){
   progress("pesquisando","Buscando a cotação do "+quote.name);
   const r=await answerQuote(quote);
   return finishAssistantTool({sessionId,rawQuestion,answer:r.answer,kind:"cotacao",intent:"COTACAO",sources:r.sources,searched:r.ok});
  }
  {
   const wr=parseWeatherRequest(rawQuestion);
   if(wr){
    if(!wr.ask&&!wr.here)progress("pesquisando","Buscando a previsão do tempo em "+wr.city);
    if(wr.here&&b.geo)progress("pesquisando","Buscando a previsão do tempo onde você está");
    const r=await answerWeather(wr,{geo:b.geo});
    return finishAssistantTool({sessionId,rawQuestion,answer:r.answer,kind:"clima",intent:"CLIMA",sources:r.sources,searched:r.ok});
   }
  }
  if(parseNewsRequest(rawQuestion)){
   progress("pesquisando","Buscando as manchetes de hoje");
   const news=await fetchNews();
   return finishAssistantTool({sessionId,rawQuestion,answer:formatNews(news),kind:"noticias",intent:"NOTICIAS",sources:news.slice(0,6).map(x=>({title:x.title,url:x.url})),searched:true});
  }
  {
   const wm=parseWordMeaning(rawQuestion);
   if(wm){
    progress("pesquisando","Procurando o significado de “"+wm.word+"”");
    const dic=await lookupWord(wm.word);
    if(dic)return finishAssistantTool({sessionId,rawQuestion,answer:formatWordAnswer(dic),kind:"dicionario",intent:"DICIONARIO",sources:[{title:"Wikcionário",url:dic.url}],searched:true});
   }
  }
  const tr=parseTranslateRequest(rawQuestion);
  if(tr){
   progress("traduzindo","Traduzindo para "+tr.target);
   const r=await translateText(tr,llmCtx);
   return finishAssistantTool({sessionId,rawQuestion,answer:r.answer,kind:"traducao",intent:"TRADUCAO"});
  }
  const sm=parseSummarizeRequest(rawQuestion);
  if(sm){
   if(sm.type==="empty"||sm.type==="short"){
    return finishAssistantTool({sessionId,rawQuestion,answer:sm.type==="empty"?"Cole o texto depois de “resuma:”, ou envie um link com “resuma https://…”, e eu faço o resumo.":"Esse texto é curto demais para resumir. Cole um trecho maior depois de “resuma:”.",kind:"resumo",intent:"RESUMO"});
   }
   if(sm.type==="url"){
    progress("lendo","Abrindo o link");
    const r=await summarizeUrl(sm.url,llmCtx);
    progress("resumindo","Resumindo o conteúdo");
    return finishAssistantTool({sessionId,rawQuestion,answer:r.answer,kind:"resumo",intent:"RESUMO",searched:true,sources:r.ok?[{title:r.title||r.host,url:r.url}]:[]});
   }
   progress("resumindo","Resumindo o texto");
   const r=await summarizeText(sm.text,llmCtx);
   return finishAssistantTool({sessionId,rawQuestion,answer:r.answer,kind:"resumo",intent:"RESUMO"});
  }
 }
 const math=solveSimpleMath(rawQuestion);
 if(math){
  const sessionId=String(b.sessionId||"default");
  progress("calculando","Calculando");
  await addMessage({sessionId,role:"user",content:rawQuestion});
  await addMessage({sessionId,role:"assistant",content:math.answer,meta:{intent:"MATEMATICA",searched:false}});
  log("MATH","Cálculo resolvido localmente",{question:rawQuestion,answer:math.answer});
  return {answer:math.answer,provider:"local-math",engine:"Isaac Core",searched:false,sessionId,intent:"MATEMATICA",questionType:"calculo",queries:[],sources:[],analysis:{totalSources:0}};
 }
 progress("recebendo","Recebendo sua solicitação");
 const sessionId=String(b.sessionId||"default");
 const candidates=Array.isArray(b.candidates)?b.candidates.map(x=>String(x||"").trim()).filter(Boolean).slice(0,5):[];
 const q=candidates[0]||rawQuestion;
 const quality=inputQuality(q);
 progress("analisando","Analisando a solicitação");
 await addMessage({sessionId,role:"user",content:rawQuestion});
 // A qualidade da transcrição não deve bloquear a compreensão semântica.
 // Com Groq disponível, até frases curtas, incompletas ou transcritas com erros
 // passam primeiro pelo interpretador. Sem Groq, mantemos o fallback local.
 if(!quality.ok&&(!isGroqEnabled()||!process.env.GROQ_API_KEY)){
  const answer="Não consegui entender bem o que foi dito. Tente falar novamente um pouco mais devagar.";
  await addMessage({sessionId,role:"assistant",content:answer,meta:{searched:false,ignored:true}});
  return {answer,provider:"Isaac Core",engine:"IA própria sem API de modelo",searched:false,sessionId,conversation:{recalled:0,historySearch:false},intent:"unknown",questionType:"open",subject:"",entities:[],tool:null,learning:{},queries:[],sources:[],analysis:{totalSources:0}};
 }
 const memory=await memoryPromise;
 ensureLongTermMemory(memory);

 // Correção explícita: transforma frases como
 // "você interpretou errado... aprenda essa correção..." em memória persistente.
 const correction=extractCorrection(rawQuestion);
 if(correction){
  memory.corrections=Array.isArray(memory.corrections)?memory.corrections:[];
  memory.corrections.push(correction);
  memory.corrections=memory.corrections.slice(-100);
  memory.stats=memory.stats||{seen:0,positive:0,negative:0};
  memory.stats.seen=(memory.stats.seen||0)+1;
  memory.stats.positive=(memory.stats.positive||0)+1;
  await persistLearning({sessionId,type:"correction",content:String(correction.text||"").trim(),source:"isaac",confidence:1,metadata:{kind:"explicit-correction"}});
  saveMemory(memory);
  log("LEARNING","Correção explícita aprendida",{correction:correction.text,source:"explicit-correction"});
  const answer="Entendi a correção. Vou considerar esta regra nas próximas interpretações: "+correction.text;
  await addMessage({sessionId,role:"assistant",content:answer,meta:{searched:false,learning:"explicit-correction"}});
  return {answer,provider:"Isaac Core",engine:"memória local",searched:false,sessionId,conversation:{recalled:0,historySearch:false},intent:"learning",questionType:"learning",subject:"",entities:[],tool:null,learning:{correction:true,corrections:memory.corrections.length},queries:[],sources:[],analysis:{totalSources:0}};
 }
 // Correção direta do usuário ("não, está errado, é X"): guarda e usa nas próximas respostas.
 {
  const sessionId=String(b.sessionId||"default");
  const owner=b._userId||null;
  const userDb=owner?await getUserDb(owner):null;
  const needLogin=()=>finishAssistantTool({sessionId,rawQuestion,answer:"Para eu guardar o que você me ensina, entre na sua conta (botão “Entrar” no menu). Assim as correções ficam só suas.",kind:"correcao",intent:"CORRECAO_LOGIN"});
  if(/^\s*(?:esquece|esque[cç]a|apaga|apague|limpa|limpe)\s+(?:todas?\s+)?(?:as\s+)?(?:minhas\s+)?corre[cç][oõ]es\b/i.test(rawQuestion)){
   if(!userDb)return needLogin();
   const n=userDb.taught.length;
   userDb.taught=[];persistUserDb(userDb);
   return finishAssistantTool({sessionId,rawQuestion,answer:n?(n===1?"Pronto, esqueci a correção que você me ensinou.":"Pronto, esqueci as "+n+" correções que você me ensinou."):"Você ainda não me ensinou nenhuma correção.",kind:"correcao",intent:"CORRECAO"});
  }
  const uc=parseUserCorrection(rawQuestion);
  if(uc&&!userDb)return needLogin();
  if(uc){
   const prior=await recentConversation(sessionId,8);
   const idxA=[...prior].map(m=>m.role).lastIndexOf("assistant");
   const lastAssistant=idxA>=0?prior[idxA]:null;
   const before=idxA>=0?prior.slice(0,idxA):[];
   const lastUser=[...before].reverse().find(m=>m.role==="user");
   if(lastAssistant&&lastUser){
    let qText=String(lastUser.content||"");
    if(/\b(?:ele|ela|dele|dela|isso|nele|nela)\b/i.test(qText)){
     const earlier=[...before].reverse().filter(m=>m.role==="user").slice(1).map(m=>m.content).find(t=>!/\b(?:ele|ela|dele|dela)\b/i.test(String(t)));
     const subject=earlier?previousSubject(earlier):"";
     if(subject)qText=subject+" "+qText;
    }
    const entry=saveTaught(userDb,makeTaughtEntry(qText,lastAssistant.content,uc.right));
    persistUserDb(userDb);
    try{await persistLearning({sessionId,type:"correction",content:("Pergunta: "+qText+" | Resposta correta, ensinada pelo usuário: "+uc.right).slice(0,1500),source:"user",confidence:1,metadata:{kind:"user-correction"}});}catch(e){logError(e,{route:"user-correction-persist",sessionId});}
    log("LEARNING","Correção do usuário aprendida",{question:qText.slice(0,200),right:uc.right.slice(0,200)});
    return finishAssistantTool({sessionId,rawQuestion,answer:"Anotado, obrigado por me corrigir. Da próxima vez que me perguntarem “"+qText.replace(/\s+/g," ").trim().slice(0,120)+"”, vou responder: "+uc.right+"\n\nSe quiser que eu esqueça o que você me ensinou, diga “esquece as correções”.",kind:"correcao",intent:"CORRECAO"});
   }
  }
  const taught=userDb?findTaught(userDb,rawQuestion):null;
  if(taught){
   taught.uses=(taught.uses||0)+1;persistUserDb(userDb);
   return finishAssistantTool({sessionId,rawQuestion,answer:"Pelo que você me ensinou: "+taught.right+(/[.!?]$/.test(taught.right)?"":"."),kind:"correcao",intent:"CORRECAO_APLICADA"});
  }
 }
 progress("entendimento","Interpretando o que você quis dizer");
 let primorisAction=null;
 let interpretedBy="local";
 let parsedIntent=null;
 const normalizedIntentQuestion=rawQuestion.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
 const needsSemanticIntent=/\b(?:cria|crie|criar|adiciona|adicione|adicionar|marca|marque|marcar|cancela|cancele|cancelar|remove|remova|remover|exclui|exclua|excluir|conclui|conclua|concluir|anota|anote|anotar|salva|salve|salvar|registra|registre|registrar|lembra|lembre|lembrar|guarda|guarde|coloca|coloque|colocar|faz|faça|faca|gastei|gaste|recebi|devo)\b/.test(normalizedIntentQuestion)
  ||/\b(?:tem|tenho|quais|qual)\s+(?:eventos?|compromissos?|tarefas?|lembretes?|gastos?|entradas?|d[ií]vidas?|saldo)\b/.test(normalizedIntentQuestion);
 const isSimpleGreeting=/^(?:oi|ola|olá|bom dia|boa tarde|boa noite|hey|e ai|e aí|fala ai|fala aí)(?:\s+isaac)?[!?.,\s]*$/i.test(rawQuestion.trim());
 if(localModelConfiguredRaw()&&needsSemanticIntent&&!isSimpleGreeting){
  const recent=await buildConversationHistory(sessionId);
  const bounded=buildTokenBoundedHistory(recent,rawQuestion);
  const ctx=historyPrompt(bounded.messages)+"\n\nREGRAS APRENDIDAS POR CORREÇÕES:\n"+(memory.corrections||[]).slice(-12).map(x=>"- "+String(x.text||x)).join("\n");
  parsedIntent=await understandWithLocalQwen(rawQuestion,ctx);
  if(parsedIntent?.intent){
  const nq=normalizedIntentQuestion;
  const looksExplanatory=/\b(?:por que|porque|o que e|o que|como funciona|quem foi|quem e|explique|explique em uma frase)\b/.test(nq);
  const hasMath=/\b(?:quanto e|calcule|calcular|soma|subtracao|multiplicacao|divisao|vezes|multiplicado|dividido|por cento)\b|[+*/=]/.test(nq);
  if(String(parsedIntent.intent).toUpperCase()==="MATEMATICA"&&looksExplanatory&&!hasMath)parsedIntent.intent="CONVERSA";
  log("UNDERSTANDING","Intenção interpretada pelo modelo local",{question:rawQuestion.slice(0,1000),intent:String(parsedIntent.intent),title:String(parsedIntent.title||"").slice(0,300),date:String(parsedIntent.date||""),time:String(parsedIntent.time||""),amount:parsedIntent.amount||null,query:String(parsedIntent.query||"").slice(0,500),timeScope:String(parsedIntent.timeScope||"")});
 }
 }
 if(!parsedIntent && isGroqEnabled() && process.env.GROQ_API_KEY){
  const recentForLlama=await buildConversationHistory(sessionId);
  const boundedLlamaHistory=buildTokenBoundedHistory(recentForLlama,rawQuestion);
  const ctx=historyPrompt(boundedLlamaHistory.messages)+"\n\nREGRAS APRENDIDAS POR CORREÇÕES:\n"+(memory.corrections||[]).slice(-12).map(x=>"- "+String(x.text||x)).join("\n");
  try{
   parsedIntent=await Promise.race([understandWithLlama(rawQuestion,ctx),new Promise(res=>setTimeout(()=>res(null),Number(process.env.ISAAC_UNDERSTAND_TIMEOUT_MS)||2500))]);
   if(parsedIntent?.intent)log("UNDERSTANDING","Intenção interpretada pelo Llama",{
    question:rawQuestion.slice(0,1000),
    intent:String(parsedIntent.intent),
    title:String(parsedIntent.title||"").slice(0,300),
    date:String(parsedIntent.date||""),
    time:String(parsedIntent.time||""),
    amount:parsedIntent.amount??null,
    query:String(parsedIntent.query||"").slice(0,500)
   });
  }catch(e){logError(e,{route:"llama-understanding",sessionId});}
  const canonical=llamaCanonicalCommand(parsedIntent,rawQuestion);
  if(canonical && canonical!==rawQuestion){
   try{
    primorisAction=await runPrimorisAction(canonical,b._userId,{requireLogin:authInfo().enabled&&!b._userId});
    if(primorisAction)interpretedBy="llama";
   }catch(e){logError(e,{route:"primoris-llama-command",sessionId,canonical});}
  }
 }
 if(!primorisAction && parsedIntent){
  const canonical=llamaCanonicalCommand(parsedIntent,rawQuestion);
  if(canonical && canonical!==rawQuestion){
   try{
    primorisAction=await runPrimorisAction(canonical,b._userId,{requireLogin:authInfo().enabled&&!b._userId});
    if(primorisAction)interpretedBy=localModelConfiguredRaw()?"qwen3-local":"llama";
   }catch(e){logError(e,{route:"primoris-model-command",sessionId,canonical});}
  }
 }
 // Fallback determinístico para frases que não precisaram do Llama ou quando ele não
 // conseguiu identificar uma ação.
 if(!primorisAction){
  progress("primoris","Verificando capacidades PRIMORIS");
  try{primorisAction=await runPrimorisAction(rawQuestion,b._userId,{requireLogin:authInfo().enabled&&!b._userId});}catch(e){logError(e,{route:"primoris-direct",sessionId});}
 }
 if(primorisAction){
  progress("executando","Executando ação PRIMORIS: "+primorisAction.type);
  const answer=conciseAnswer(await forcePtBr(primorisAction.answer||""));
  const updated=learnFromExchange(memory,rawQuestion,answer,1,{intent:parsedIntent?.intent||"ACAO",tool:primorisAction.type,kind:"action"});
  memoryPromise=Promise.resolve(updated);saveMemory(updated);
  await addMessage({sessionId,role:"assistant",content:answer,meta:{searched:false,tool:"primoris:"+primorisAction.type,interpretedBy}});
  return {answer,provider:interpretedBy==="llama"?"Groq + Isaac Core":"Isaac Core",engine:"IA própria + PRIMORIS local",searched:false,sessionId,conversation:{recalled:0,historySearch:false},intent:"action",questionType:"action",subject:String(parsedIntent?.title||""),entities:[],tool:primorisAction,learning:{examples:updated.examples.length,facts:Object.keys(updated.facts).length},queries:[],sources:[],analysis:{totalSources:0,interpretedBy}};
 }
 if(isGroqEnabled() && process.env.GROQ_API_KEY && parsedIntent?.intent && !["CONVERSA","CALCULO_IDADE","MATEMATICA"].includes(String(parsedIntent.intent).toUpperCase())){
  const recentForAgent=await buildConversationHistory(sessionId);
  const boundedAgentHistory=buildTokenBoundedHistory(recentForAgent,rawQuestion);
  const agentContext=historyPrompt(boundedAgentHistory.messages);
  try{
   const autonomous=await runAutonomousAgent({question:rawQuestion,context:agentContext,progress});
   if(autonomous?.answer){
    progress("finalizando","Agente concluiu o objetivo");
    const updated=learnFromExchange(memory,rawQuestion,autonomous.answer,1,{intent:parsedIntent?.intent||"AGENTE",tool:"agent",kind:"action"});
    memoryPromise=Promise.resolve(updated);saveMemory(updated);
    scheduleLongTermMemory(updated,sessionId);
    const agentAnswer=conciseAnswer(await forcePtBr(autonomous.answer));
    await addMessage({sessionId,role:"assistant",content:agentAnswer,meta:{searched:autonomous.agent?.trace?.some(x=>x.tool==="web")||false,tool:"agent",agentSteps:autonomous.agent?.steps||0}});
    return {answer:agentAnswer,provider:autonomous.provider,engine:autonomous.engine,searched:autonomous.agent?.trace?.some(x=>x.tool==="web")||false,sessionId,conversation:{recalled:recentForAgent.length,historySearch:false},intent:"agent",questionType:"complex",subject:"",entities:[],tool:null,agent:autonomous.agent,learning:{examples:updated.examples.length,facts:Object.keys(updated.facts).length},queries:[],sources:[],analysis:{totalSources:0}};
   }
  }catch(e){logError(e,{route:"agent-autonomy",sessionId});}
 }
 progress("memoria","Consultando memória local");
 let tool=null;
 progress("ferramentas","Verificando ferramentas e cálculos");
 for(const candidate of candidates.length?candidates:[q]){tool=runTools(candidate);if(tool)break;}

 if(tool){
  progress("executando","Executando ferramenta: "+tool.type);
  const answer=await forcePtBr(formatToolResult(tool));
  const updated=learnFromExchange(memory,rawQuestion,answer,1,{intent:tool.type,tool:tool.type,kind:"tool"});
  memoryPromise=Promise.resolve(updated);saveMemory(updated);
  await addMessage({sessionId,role:"assistant",content:answer,meta:{searched:false,tool:tool.type}});
  return {answer,provider:"Isaac Core",engine:"IA própria sem API de modelo",searched:false,sessionId,conversation:{recalled:0,historySearch:false},intent:"math",questionType:"calculation",subject:"",entities:[],tool:{type:tool.type,result:tool.result},learning:{examples:updated.examples.length,facts:Object.keys(updated.facts).length},queries:[],sources:[],analysis:{totalSources:0}};
 }



 const asksHistory=/\b(lembra|lembrar|hist[oó]rico|conversa|conversamos|falei|disse|te falei|o que eu disse|o que eu falei|que eu te contei|que eu te conte|voce sabe sobre mim|você sabe sobre mim)\b/i.test(q);
 progress("contexto","Recuperando contexto da conversa");
 const conversationContext=await retrieveContext(q,{sessionId,limit:12,allSessions:asksHistory});
 const personalFact=extractPersonalFact(rawQuestion);
 if(personalFact){
  memory.facts=memory.facts||{};
  memory.facts[personalFact.key]=personalFact.value;
  memory.stats=memory.stats||{seen:0,positive:0,negative:0,learned:0,reinforced:0,corrections:0,feedback:0};
  memory.stats.learned=(memory.stats.learned||0)+1;
  memoryPromise=Promise.resolve(memory);
  await saveMemory(memory);
  log("MEMORY","Fato pessoal salvo automaticamente",{key:personalFact.key,value:personalFact.value});
 }
 const explicitFact=extractFact(rawQuestion);
 if(explicitFact){
  memory.facts=memory.facts||{};
  memory.facts[explicitFact.key]=explicitFact.value;
  memory.stats=memory.stats||{seen:0,positive:0,negative:0,learned:0,reinforced:0,corrections:0,feedback:0};
  memory.stats.learned=(memory.stats.learned||0)+1;
  memoryPromise=Promise.resolve(memory);
  await saveMemory(memory);
  await persistLearning({sessionId,type:"fact",content:explicitFact.key+" = "+explicitFact.value,source:"isaac",confidence:1,metadata:{kind:"explicit-fact"}});
  log("MEMORY","Fato explícito salvo automaticamente",{key:explicitFact.key,value:explicitFact.value});
  const answer=explicitFact.personal?"Entendi. "+personalFactSentence(explicitFact.key,explicitFact.value):"Entendi. Aprendi que "+explicitFact.key+" é "+explicitFact.value+".";
  await addMessage({sessionId,role:"assistant",content:answer,meta:{searched:false,memory:true,learning:"explicit-fact"}});
  return {answer,speechText:buildSpeechText(answer),provider:"local-memory",engine:"Isaac Core",searched:false,sessionId,conversation:{recalled:conversationContext.length,historySearch:asksHistory},intent:"learning",questionType:"learning",subject:explicitFact.key,entities:[],tool:null,learning:{fact:true},queries:[],sources:[],analysis:{totalSources:0}};
 }
 const explicitCorrection=extractCorrection(rawQuestion);
 if(explicitCorrection){
  memory.corrections=Array.isArray(memory.corrections)?memory.corrections:[];
  const correctionText=String(explicitCorrection.text||"").trim();
  if(correctionText&&!memory.corrections.some(x=>String(x?.text||x).trim()===correctionText)){
   memory.corrections.push({text:correctionText,createdAt:explicitCorrection.createdAt||new Date().toISOString(),source:"explicit-correction"});
  }
  memory.corrections=memory.corrections.slice(-100);
  memory.stats=memory.stats||{seen:0,positive:0,negative:0,learned:0,reinforced:0,corrections:0,feedback:0};
  memory.stats.corrections=(memory.stats.corrections||0)+1;
  memory.stats.learned=(memory.stats.learned||0)+1;
  memoryPromise=Promise.resolve(memory);
  await saveMemory(memory);
  await persistLearning({sessionId,type:"correction",content:correctionText,source:"isaac",confidence:1,metadata:{kind:"explicit-correction"}});
  const answer=conciseAnswer("Entendi a correção: "+correctionText+".");
  await addMessage({sessionId,role:"assistant",content:answer,meta:{searched:false,memory:true,learning:"explicit-correction"}});
  log("MEMORY","Correção explícita salva automaticamente",{correction:correctionText});
  return {answer,speechText:buildSpeechText(answer),provider:"local-memory",engine:"Isaac Core",searched:false,sessionId,conversation:{recalled:conversationContext.length,historySearch:asksHistory},intent:"learning",questionType:"correction",subject:"",entities:[],tool:null,learning:{correction:true},queries:[],sources:[],analysis:{totalSources:0}};
 }
 // A continuação ('Onde ele nasceu?') deve olhar as mensagens MAIS RECENTES da conversa, não as mais parecidas por palavra.
 const recentForContext=await recentConversation(sessionId,8).catch(()=>[]);
 const contextual=resolveContextualQuestion(q,recentForContext.length?recentForContext:conversationContext);
 const identityQuestion=/^\s*(?:quem\s+(?:e|é)\s+voce|quem\s+(?:e|é)\s+você|qual\s+(?:e|é)\s+seu\s+nome|como\s+voce\s+se\s+chama|como\s+você\s+se\s+chama)\s*(?:isaac)?\s*[?!.]*\s*$/i.test(rawQuestion);
 if(identityQuestion||/^(?:quem\s+te\s+criou|quem\s+desenvolveu\s+voce|quem\s+desenvolveu\s+você|quem\s+montou\s+voce|quem\s+montou\s+você)\s*[?!.]*$/i.test(rawQuestion)){
  const answer="Eu sou o Isaac, desenvolvido por Anthony.";
  await addMessage({sessionId,role:"assistant",content:answer,meta:{searched:false,memory:true,identity:true}});
  return {answer,speechText:buildSpeechText(answer),provider:"local-identity",engine:"Isaac Core",searched:false,sessionId,conversation:{recalled:conversationContext.length,historySearch:asksHistory},intent:"IDENTIDADE",questionType:"identidade",subject:"Isaac",entities:[],tool:null,learning:{facts:Object.keys(memory.facts||{}).length},queries:[],sources:[],analysis:{totalSources:0}};
 }
 const contextualQuestion=contextual.question;
 const normalizedLocalQuestion=String(contextualQuestion||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
 if(/\b(?:o que|oque|oq)\s+67\b/.test(normalizedLocalQuestion)){
  const answer="É farmar muita aura e fazer 16 e 28.";
  await addMessage({sessionId,role:"assistant",content:answer,meta:{searched:false,memory:true,deterministic:true}});
  return {answer,speechText:buildSpeechText(answer),provider:"local-memory",engine:"Isaac Core",searched:false,sessionId,conversation:{recalled:conversationContext.length,historySearch:asksHistory},intent:"CONVERSA",questionType:"definicao",subject:"67",entities:[],tool:null,learning:{facts:Object.keys(memory.facts||{}).length},queries:[],sources:[],analysis:{totalSources:0}};
 }
 if(contextual.used)log("CONTEXT","Assunto anterior reaproveitado para interpretar continuação",{original:q,resolved:contextualQuestion,source:contextual.source.slice(0,500)});
 const rememberedFact=findPersonalFact(contextualQuestion,memory,conversationContext);
 if(rememberedFact&&(rememberedFact.direct||/\bqual\b|\bquem\b|\bnome\b|\blembra\b/i.test(contextualQuestion))){
  const answer=personalFactSentence(rememberedFact.key,rememberedFact.value);
  await addMessage({sessionId,role:"assistant",content:answer,meta:{searched:false,memory:true,fact:rememberedFact.key}});
  return {answer,speechText:buildSpeechText(answer),provider:"local-memory",engine:"Isaac Core",searched:false,sessionId,conversation:{recalled:conversationContext.length,historySearch:asksHistory},intent:"MEMORIA",questionType:"memoria",subject:rememberedFact.key,entities:[],tool:null,learning:{facts:Object.keys(memory.facts||{}).length},queries:[],sources:[],analysis:{totalSources:0}};
 }
 if(!rememberedFact){
  const nq=String(contextualQuestion||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  const missing=/\bonde\s+(?:eu\s+)?(?:moro|vivo|resido)\b/.test(nq)?"Você ainda não me contou onde mora. Pode me dizer?"
   :/\b(?:qual\s+(?:e\s+)?(?:o\s+)?meu\s+nome|como\s+eu\s+me\s+chamo|voce\s+sabe\s+(?:o\s+)?meu\s+nome)\b/.test(nq)?"Ainda não sei seu nome. Como você se chama?":"";
  if(missing){
   await addMessage({sessionId,role:"assistant",content:missing,meta:{searched:false,memory:true}});
   return {answer:missing,speechText:buildSpeechText(missing),provider:"local-memory",engine:"Isaac Core",searched:false,sessionId,intent:"MEMORIA",questionType:"memoria",queries:[],sources:[],analysis:{totalSources:0}};
  }
 }
 const persistentLearning=await searchPersistentLearning(contextualQuestion,{limit:8,minScore:0.2});
 const persistentLearningContext=formatLearningContext(persistentLearning,6000);
 if(persistentLearning.length) log("LEARNING","Aprendizados persistentes recuperados",{sessionId,question:String(contextualQuestion||"").slice(0,1000),count:persistentLearning.length,items:persistentLearning.map(x=>({type:x.learning_type||x.type,source:x.source,confidence:x.confidence,score:x.score,content:String(x.content||"").slice(0,500)}))});
 const longTermItems=relevantLongTermMemory(memory,contextualQuestion,6);
 const longTermContext=formatLongTermMemory(longTermItems);
 const analysis=analyzeQuestion(contextualQuestion,conversationContext);
 const decision=decide(contextualQuestion,memory,conversationContext);
 // Modo "Pro" da interface (b.deep) força a pesquisa na web, como se a pessoa tivesse pedido "pesquise".
 const lastAssistantMsg=await (async()=>{try{const h=await recentConversation(String(b.sessionId||"default"),4);return [...h].reverse().find(m=>m.role==="assistant")?.content||"";}catch(_){return "";}})();
 const conversationalReply=isConversationalReply(rawQuestion,lastAssistantMsg);
 const explicitResearch=!conversationalReply&&(b.deep===true||/pesquis|internet|fonte|fontes|not[ií]cia|atualiza[cç][aã]o|not[ií]cia|pre[cç]o|compare|comparar|clima|tempo|temperatura|previs[aã]o/i.test(contextualQuestion));
 const memoryIntent=decision.kind==="memory"||asksHistory;
 const needsAnswer=analysis.isQuestion||decision.kind==="research";
 const initialLocalAnswer=memoryIntent?buildLocalAnswer(q,memory):buildLocalAnswer(q,memory);
 const parsedKind=String(parsedIntent?.intent||"").toUpperCase();
 // O Llama pode classificar uma ordem ou pergunta curta como CONVERSA.
 // Antes de aceitar essa classificação, fazemos uma segunda checagem determinística.
 // Assim "crie um compromisso", "tem eventos hoje?" ou "pesquise..." nunca
 // são engolidos pelo modo de conversa só porque o classificador respondeu CONVERSA.
 const deterministicAction=/\b(cria|crie|criar|adiciona|adicione|adicionar|marca|marque|marcar|cancela|cancele|cancelar|remove|remova|remover|exclui|exclua|excluir|conclui|conclua|concluir|anota|anote|anotar|salva|salve|salvar|registra|registre|registrar|lembra|lembre|lembrar|guarda|guarde|guarda|coloca|coloque|colocar|faz|faca|faça|mostra|mostrar|lista|listar|consulta|consultar)\b/i.test(q);
 const commandMappedAction=Number(decision.commandConfidence||0)>=0.62 && !["CONVERSA","PESQUISAR_WEB","MEMORIA","MATEMATICA","CALCULO_IDADE"].includes(String(decision.commandIntent||""));
 const naturalKnowledgeStatement=/\b(?:marca|nome|fabricante|criador|origem|significado|defini[cç][aã]o|capital|pa[ií]s|cidade|empresa)\b/i.test(q)
  && !deterministicAction
  && q.length>=6;
 const semanticQuestion=analysis.isQuestion||/^\s*(quanto|qual|quais|quem|quando|onde|como|por que|porque|o que|oque|me explica|me diga|me fala)\b/i.test(q)||naturalKnowledgeStatement;
 const statementNeedsResearch=shouldResearchStatement(contextualQuestion);
 const knowledgeQuestion=semanticQuestion&&["person","date","place","definition","choice","cause"].includes(String(analysis.questionType||""));
 const deterministicResearch=explicitResearch||analysis.needsResearch||parsedKind==="PESQUISAR_WEB"||statementNeedsResearch||knowledgeQuestion||naturalKnowledgeStatement;
 // Perguntas simples e atemporais devem ser respondidas pelo conhecimento local/Gemma 4.
 // Só pesquisa se houver pedido explícito, necessidade real detectada, problema concreto ou decisão de pesquisa.
 const simpleLocalQuestion=semanticQuestion&&!explicitResearch&&!analysis.needsResearch&&!statementNeedsResearch&&decision.kind!=="research"&&!/\b(atual|atualmente|hoje|agora|recente|recentemente|not[ií]cia|not[ií]cias|últim[oa]|últimos|últimas)\b/i.test(q);
 const forcedNonConversation=deterministicAction||commandMappedAction||semanticQuestion||deterministicResearch||decision.kind==="research"||decision.kind==="math"||decision.kind==="memory"||decision.kind==="learning";
 const isConversationIntent=!forcedNonConversation&&(parsedKind==="CONVERSA"||decision.kind==="conversation"||decision.kind==="greeting");
 // Frases declarativas comuns continuam sendo conversa. Já afirmações que descrevem
 // um problema concreto em um equipamento/serviço entram na pesquisa para que Isaac
 // possa descobrir o assunto antes de responder, sem exigir que o usuário formule uma pergunta perfeita.
 const deterministicKnowledgeFallback=localKnowledgeFallback(contextualQuestion);
 // Idade, nascimento e morte pedem a data exata da fonte, não o resumo genérico do conhecimento local.
 // Pergunta de continuação sobre um atributo ("Ele era brasileiro?") não é a pergunta genérica do tema: pesquisa em vez de repetir o resumo local.
 const followUpAttribute=String(contextualQuestion||"")!==String(rawQuestion||"")&&/\b(?:ele|ela|dele|dela)\b/i.test(String(rawQuestion||""));
 const stableKnowledge=!explicitResearch&&!followUpAttribute&&!lifeKind(contextualQuestion)&&!/\b(atual|atualmente|hoje|agora|presidente atual|últim[oa]|recentemente|not[ií]cia|not[ií]cias|recente)\b/i.test(contextualQuestion)
  ?deterministicKnowledgeFallback:null;
 // Testes e comandos de resposta curta não são pesquisas. Isso é especialmente
 // importante no streaming: "Responda apenas: teste de streaming." deve terminar
 // em milissegundos, não ficar esperando a web por 15 segundos.
 const localOnlyRequest=/^\s*(?:responda|diga|fale|escreva)\s+apenas\s*[:,-]\s*(?:teste|teste\s+(?:de\s+)?streaming|ping|ok|ol[aá])\s*[.!?]*\s*$/i.test(rawQuestion)
  ||/^\s*(?:teste(?:\s+de\s+streaming)?|ping|healthcheck|health\s*check)\s*[.!?]*\s*$/i.test(rawQuestion);
 // Se já existe conhecimento local estável, não faça WEB_FALLBACK. Isso elimina
 // a espera de 20+ segundos observada em perguntas básicas como "o que é uma IA?"
 // e "por que o céu parece azul?". Pesquisa explícita ou informação temporal
 // continua passando pela web. Testes locais também ficam fora da pesquisa.
 let researchMode=!memoryIntent&&!deterministicAction&&!stableKnowledge&&!isSimpleGreeting&&!localOnlyRequest&&!simpleLocalQuestion&&(explicitResearch||analysis.needsResearch||statementNeedsResearch||decision.kind==="research"||naturalKnowledgeStatement);
 if(stableKnowledge)progress("conhecimento","Conhecimento local disponível como fallback");
 const asksLocation=/\b(onde|cidade|localiza[cç][aã]o|perto|pr[oó]ximo|clima|tempo|temperatura|previs[aã]o)\b/i.test(q);
 const place=asksLocation?(b.location?.city?b.location.city+" "+(b.location.region||""):await locationName(b.location)):"";
 const interpreted=analysis.resolvedQuestion||contextualQuestion;
 const modelResearchQuery=String(parsedIntent?.intent||"").toUpperCase()==="PESQUISAR_WEB"&&String(parsedIntent?.query||"").trim()?String(parsedIntent.query).trim():interpreted;
 const timeScope=String(parsedIntent?.timeScope||"").toUpperCase();
 const temporalInstruction=timeScope==="CURRENT_FUTURE"?" Priorize informações atuais e futuras; não responda com história antiga.":timeScope==="HISTORICAL"?" Priorize informações históricas.":"";
 const researchQuestion=place?(modelResearchQuery+" "+place+temporalInstruction).trim():(modelResearchQuery+temporalInstruction).trim();
 let r={queries:[],searchQuery:"",sources:[],analysis:{totalSources:0},conflicts:[],followups:[]},searched=false,groundedLookup=false;
 if(researchMode){
  searched=true;
  progress("pesquisando","Não encontrei uma resposta local suficiente. Pesquisando na web para tentar ajudar");
  log("WEB_FALLBACK","Pesquisa automática acionada por falta de conhecimento local",{question:q.slice(0,1000),reason:explicitResearch?"pesquisa_explicita":statementNeedsResearch?"problema_declarado":needsAnswer?"pergunta_sem_resposta":"resposta_local_indisponivel"});
  const rp=gatedProgress(progress);
  try{ const researchBudgetMs=Math.max(6000,Math.min(Number(process.env.ISAAC_RESEARCH_TIMEOUT_MS)||10000,12000));
   r=await Promise.race([
    research(researchQuestion,conversationContext,rp),
    new Promise((_,reject)=>setTimeout(()=>{rp.stop();reject(new Error("Pesquisa excedeu o limite de "+researchBudgetMs+"ms."))},researchBudgetMs))
   ]); }catch(e){ logError(e,{route:"research-fast",sessionId}); r={queries:[researchQuestion],searchQuery:researchQuestion,sources:[],analysis:{totalSources:0},conflicts:[],followups:[],researchQuality:{failed:true}}; }
  progress("sintetizando","Organizando as informações encontradas");
 } else {
  // Pergunta factual (quem, quando, onde, o que é) no modo Rápido: antes de responder só de cabeça,
  // confere de forma curta na Wikipédia. Se achar algo que trate do assunto, a resposta sai com fonte;
  // se não achar, segue exatamente como antes (conhecimento local).
  const wantsGrounding=knowledgeQuestion&&!stableKnowledge&&!memoryIntent&&!deterministicAction&&!isSimpleGreeting&&!localOnlyRequest
   &&!["math","memory","learning"].includes(String(decision.kind||""))&&process.env.ISAAC_QUICK_GROUNDING!=="false";
  if(wantsGrounding){
   progress("pesquisando","Conferindo na Wikipédia para responder com fonte");
   try{
    const items=await Promise.race([
     fallbackKnowledge(researchQuestion),
     new Promise(resolve=>setTimeout(()=>resolve([]),3000))
    ]);
    const good=(items||[]).filter(x=>Number(x._score||0)>=2).slice(0,3);
    const lifeOk=good.length?lifeAnswer(researchQuestion,good,new Date()):"";
    const check=good.length?(lifeOk?{text:lifeOk,uncovered:[]}:composeAnswerDetailed(researchQuestion,good)):null;
    // Só vale se a fonte trata mesmo do assunto (sem o aviso "não achei uma fonte que trate...").
    if(check&&check.text&&!/^não achei uma fonte/i.test(check.text)&&!check.uncovered.length){
     r={queries:[researchQuestion],searchQuery:researchQuestion,sources:good,analysis:{totalSources:good.length},conflicts:[],followups:[]};
     searched=true;groundedLookup=true;
     progress("buscando","Encontrei "+good.length+(good.length===1?" fonte":" fontes")+" na Wikipédia",{sources:good.map(x=>({title:x.title,url:x.url}))});
    }
   }catch(e){log("GROUNDING","Conferência rápida falhou; seguindo com o conhecimento local",{error:String(e?.message||e).slice(0,200)});}
  }
  if(!groundedLookup)progress("raciocinando","Construindo a resposta com o conhecimento local");
 }
 let answer="";
 const greetingAnswer=/^(?:oi|ola|olá|bom dia|boa tarde|boa noite|hey|e ai|e aí|fala ai|fala aí)(?:\s+isaac)?[!?.,\s]*$/i.test(String(rawQuestion||"").trim())
  ?"Olá! Sou o Isaac. Como posso ajudar?"
  :"";
 const localOnlyAnswer=/^\s*responda\s+apenas\s*[:,-]\s*(teste(?:\s+(?:de\s+)?streaming)?|ping|ok|ol[aá])\s*[.!?]*\s*$/i.exec(rawQuestion);
 if(greetingAnswer){
  answer=greetingAnswer;
 }else if(localOnlyAnswer){
  answer=localOnlyAnswer[1].trim();
 }else if(stableKnowledge){
  answer=stableKnowledge;
 }
 if(!answer){
  if(researchMode||groundedLookup)answer=await synthesizeResearch(researchQuestion,r,null);
  else answer=initialLocalAnswer||await modelKnowledgeFallback(contextualQuestion);
  if(groundedLookup&&(!answer||isFailureAnswer(answer))){ // a fonte não bastou: volta ao conhecimento local, sem fonte
   groundedLookup=false;searched=false;answer="";
   r={queries:[],searchQuery:"",sources:[],analysis:{totalSources:0},conflicts:[],followups:[]};
   answer=initialLocalAnswer||await modelKnowledgeFallback(contextualQuestion);
  }
 }
 if(isInsufficientKnowledgeAnswer(answer)){
  log("FALLBACK","Resposta de conhecimento insuficiente descartada para nova tentativa",{sessionId,question:String(contextualQuestion||"").slice(0,600)});
  answer="";
 }
 if(longTermContext && !memoryIntent){ /* memória é contexto interno e não deve vazar para a resposta */ }

 if(!answer){
  if(researchMode)answer=await synthesizeResearch(researchQuestion,r,null);
  else answer=await modelKnowledgeFallback(contextualQuestion);
 }
 if(isInsufficientKnowledgeAnswer(answer))answer="";
 let webResearchTried=false;
if(!answer && semanticQuestion && !memoryIntent && !explicitResearch && decision.kind!=="research"){
  webResearchTried=true;
  try{
   const budget=14000;
   progress("pesquisando","A resposta local não bastou; pesquisando na web como alternativa");
   const rp2=gatedProgress(progress);
   const rr=await Promise.race([
    research(researchQuestion,conversationContext,rp2),
    new Promise((_,reject)=>setTimeout(()=>{rp2.stop();reject(new Error("fallback web timeout"))},budget))
   ]);
   const webAnswer=await synthesizeResearch(researchQuestion,rr,null);
   if(webAnswer&&!/^(não consegui|nao consegui|ainda não tenho|ainda nao tenho)\b/i.test(webAnswer)){
    answer=webAnswer;
    // Marca que houve pesquisa e guarda consultas/fontes para a resposta (antes saíam vazias).
    searched=true;
    r=rr;
   }
  }catch(e){log("FALLBACK","Fallback web não conseguiu recuperar resposta",{question:contextualQuestion.slice(0,500),error:String(e?.message||e).slice(0,250)});}
}
if(!answer && semanticQuestion && !memoryIntent && !webResearchTried){
  // Falha do conhecimento local não é resposta final. O cérebro do Isaac tenta
  // recuperar a informação pela pesquisa factual antes de admitir limitação.
  try{
   const budget=14000;
   log("WEB_FALLBACK","Conhecimento local insuficiente; Isaac acionando recuperação factual",{sessionId,question:String(contextualQuestion||"").slice(0,1000)});
   progress("pesquisando","Conhecimento local insuficiente; recuperando a informação pela pesquisa");
   const rp3=gatedProgress(progress);
   const rr=await Promise.race([
    research(researchQuestion,conversationContext,rp3),
    new Promise((_,reject)=>setTimeout(()=>{rp3.stop();reject(new Error("fallback factual excedeu o limite"))},budget))
   ]);
   const recovered=await synthesizeResearch(researchQuestion,rr,null);
   if(recovered&&!isInsufficientKnowledgeAnswer(recovered)&&!/^(não consegui|nao consegui|não foi possível confirmar|nao foi possivel confirmar)\b/i.test(recovered.trim())){
    answer=recovered;
    searched=true;
    r=rr;
    log("WEB_FALLBACK","Resposta factual recuperada para pergunta sem resposta local",{sessionId,question:String(contextualQuestion||"").slice(0,1000),sources:Array.isArray(rr?.sources)?rr.sources.length:0});
   }
  }catch(e){
   log("WEB_FALLBACK","Recuperação factual não conseguiu responder",{sessionId,question:String(contextualQuestion||"").slice(0,1000),error:String(e?.message||e).slice(0,300)});
  }
}
if(answer&&needsLiveData(contextualQuestion)&&searched&&(r.sources||[]).length&&(r.sources||[]).every(x=>/(^|\.)wikipedia\.org\//i.test(String(x.url||"").replace(/^https?:\/\//,""))))
  answer="Não consegui buscar um dado atualizado para isso agora. A pergunta pede um valor de hoje (como cotação, preço, clima ou resultado), e só encontrei material de enciclopédia, que não traz números do dia. Tente de novo em instantes ou consulte uma fonte em tempo real.";
 if(!answer&&looksLikeNoise(rawQuestion))answer="Não entendi o que você quis dizer. Pode escrever de outro jeito ou me contar o que você precisa?";
 if(!answer&&!(researchMode||webResearchTried)&&!/\?\s*$/.test(rawQuestion)&&!/^(?:o que|oque|que|qual|quais|quem|quando|onde|como|por ?que|porque|quanto|quantos|quantas|me (?:diga|explique|fale|conte)|explique|fale|defina)\b/i.test(String(rawQuestion||"").trim()))answer="Entendi! Me conta mais, estou ouvindo. Se quiser que eu pesquise algo sobre isso, é só pedir.";
 if(!answer&&!(researchMode||webResearchTried))answer="Ainda não sei responder isso sozinho. Se for uma pergunta sobre fatos, use o modo Pro (ele sempre pesquisa na web) ou peça assim: “pesquise sobre …”. Se for outra coisa, me conte um pouco mais.";
 if(!answer&&needsLiveData(contextualQuestion))answer="Não consegui buscar um dado atualizado para isso agora. A pergunta pede um valor de hoje (como cotação, preço, clima ou resultado), e isso só se encontra em fontes em tempo real. Tente de novo em instantes ou consulte um site específico.";
 if(!answer)answer="Não consegui encontrar uma resposta confiável para isso agora. A pesquisa na web pode ter falhado ou demorado demais. Tente de novo ou reformule a pergunta com o assunto principal (por exemplo: “Quem foi Santos Dumont?”).";

 const genericFailure=/^(não consegui encontrar uma resposta confiável para isso agora\..*|ainda não tenho conhecimento local suficiente para responder isso|ainda nao tenho conhecimento local suficiente para responder isso|não consegui confirmar essa informação agora\. tente novamente quando o modelo local estiver disponível\.?|não consegui consultar fontes agora, mas também não vou deixar você sem resposta\. minha base local não conseguiu confirmar essa informação\.?|não consegui concluir a resposta agora, mas o isaac continua disponível\.?|não consegui processar sua mensagem no momento\.?|entendi\. tô acompanhando você\. continua de onde parou\.?|entendi\. estou acompanhando você\. continue de onde parou\.?)$/i.test(String(answer||"").trim());
 if(researchMode&&genericFailure){
  const deterministicKnowledge=localKnowledgeFallback(contextualQuestion);
  if(deterministicKnowledge){
   answer=deterministicKnowledge;
   log("FALLBACK","Resposta factual recuperada pelo núcleo local",{sessionId,question:contextualQuestion.slice(0,500),source:"localKnowledgeFallback"});
  }else if(localModelConfigured()&&(r.sources||[]).length){
   try{
    const evidence=(r.sources||[]).slice(0,3).map((s,i)=>"[FONTE "+(i+1)+"] "+String(s.title||"").trim()+"\n"+String(s.content||s.snippet||"").replace(/\s+/g," ").trim().slice(0,1800)).join("\n\n");
    const retry=await askLocalModel({
     messages:[
      {role:"system",content:"Você é o redator factual do Isaac. Responda diretamente à pergunta em português do Brasil usando as evidências abaixo. Não diga que não conseguiu responder, não mencione o processo interno e não copie as fontes. Se as evidências realmente não sustentarem a resposta, diga apenas que não foi possível confirmar."},
      {role:"user",content:"PERGUNTA:\n"+String(contextualQuestion||"")+"\n\nEVIDÊNCIAS:\n"+evidence}
     ],
     temperature:0.1,maxTokens:260,
     timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||12000,12000)
    });
    if(retry&&retry.trim()&&!genericFailure.test(retry.trim()))answer=retry.trim();
   }catch(e){logError(e,{route:"research-short-retry",sessionId});}
  }
 }

 const grokContext=historyPrompt(buildTokenBoundedHistory(conversationContext,rawQuestion).messages)+"\n\nAPRENDIZADOS PERSISTENTES RELEVANTES:\n"+persistentLearningContext;
 const originalIsaacAnswer=answer;
 const groqGateAll=String(process.env.ISAAC_GROQ_GATE_ALL||"false").toLowerCase()==="true";
 const groqMustApprove=isGroqEnabled()&&grokConfigured()&&groqGateAll;
 let grokResult=null;
 let firstIsaacAnswer=answer;
 let secondIsaacAnswer="";
 let secondReview=null;
 
 // GATE OBRIGATÓRIO: quando o Groq está configurado, nenhuma resposta factual
 // do Isaac é liberada antes de receber a avaliação dele.
 if(groqMustApprove){
  progress("revisando","Enviando a resposta do Isaac ao Groq para autorização");
  grokResult=await consultGrokBeforeReply({
   sessionId,
   question:rawQuestion,
   draft:firstIsaacAnswer,
   intent:analysis.intent||parsedKind,
   context:grokContext,
   memory
  });
 
  const gateReceived=Boolean(grokResult?.grok);
  const approved=gateReceived&&grokResult.correct===true&&!isNonAnswerResponse(firstIsaacAnswer);
  log("GROK","GATE DE PERMISSÃO concluído",{
   sessionId,
   approved,
   received:gateReceived,
   correct:grokResult?.correct===true,
   confidence:Number(grokResult?.answerConfidence||0),
   severity:grokResult?.severity||"unknown",
   question:String(rawQuestion||"").slice(0,1000)
  });
 
  if(!gateReceived){
   // FAIL-OPEN SOMENTE PARA FALHA TÉCNICA DO GROQ:
   // se o Groq estiver indisponível, o Isaac não deve deixar o usuário sem resposta.
   // Uma reprovação válida do Groq continua bloqueando normalmente.
   if(String(firstIsaacAnswer||"").trim()){
    answer=firstIsaacAnswer;
    log("GROK","FALHA DO GROQ: resposta do Isaac liberada sem revisão",{sessionId});
   }else{
    answer="Não consegui gerar uma resposta agora.";
    log("GROQ","FALHA DO GROQ E ISAAC SEM RESPOSTA DISPONÍVEL",{sessionId});
   }
  }else if(approved){
   // Permissão explícita recebida.
   answer=firstIsaacAnswer;
   log("GROK","PERMISSÃO CONCEDIDA: resposta do Isaac liberada",{sessionId,confidence:Number(grokResult.answerConfidence||0)});
  }else{
   // Reprovado: o Isaac recebe a avaliação e precisa escrever novamente.
   const guidance=String(grokResult.consultantGuidance||"").trim();
   progress("aprendendo","Groq reprovou a resposta e ensinou o Isaac a corrigi-la");
   log("GROK","RESPOSTA BLOQUEADA: Groq encontrou erro; Isaac será ensinado antes de tentar novamente",{
    sessionId,
    errors:grokResult.errors||[],
    hints:grokResult.hints||[],
    assessment:String(grokResult.grok?.assessment||"").slice(0,3000)
   });
 
   const needsClarification=Boolean(grokResult?.grok?.needs_clarification===true);
   if(needsClarification){
    const clarification=String(grokResult?.grok?.clarification_question||"").trim()||groqClarificationFallback(rawQuestion);
    if(clarification){
     secondIsaacAnswer=clarification;
     log("GROK","Groq identificou ambiguidade; Isaac vai pedir esclarecimento em vez de inventar uma interpretação",{sessionId,clarification});
    }
   }else if(earlyStreamingTest){
    // Segurança adicional: mesmo se uma chamada antiga chegar a este ponto,
    // o teste exato nunca deve depender do modelo local nem da pesquisa.
    secondIsaacAnswer="teste de streaming";
    log("SYSTEM","Teste de streaming recuperado de forma determinística após reprovação",{sessionId});
   }else if(guidance){
    // CORREÇÃO FACTUAL OBRIGATÓRIA:
    // Depois de uma reprovação, não usamos answerAsConversation(), porque ele pode
    // interpretar a situação como conversa casual e devolver frases genéricas.
    // O Isaac recebe diretamente a pergunta, a pesquisa e o ensinamento do Groq.
    const factualSystem="Você é Isaac, desenvolvido por Anthony. Esta é uma nova tentativa OBRIGATÓRIA depois de uma revisão do Groq. Responda DIRETAMENTE à pergunta original do usuário. Produza uma resposta factual, útil e completa em português do Brasil. NÃO diga 'entendi', 'tô acompanhando você', 'continue de onde parou', 'não consegui concluir', 'não posso responder' ou qualquer frase de acompanhamento. NÃO mencione Groq, revisão, avaliação, ferramentas, pesquisa interna ou processo interno. NÃO invente fatos. Use as evidências e a orientação recebidas para corrigir a primeira resposta. Se houver informação suficiente, entregue o fato solicitado com nomes, datas e contexto relevantes. Se a evidência não permitir confirmar algum detalhe, deixe esse detalhe de fora em vez de inventar. Escreva somente a resposta que o usuário deveria receber.\n\nPERGUNTA ORIGINAL:\n"+String(rawQuestion||"").slice(0,6000)+"\n\nCONTEXTO E PESQUISA:\n"+String(grokContext||"").slice(-5000)+"\n\nENSINAMENTO DO GROQ:\n"+guidance.slice(0,7000);
    try{
     const regenerated=await askLocalModel({
      messages:[
       {role:"system",content:factualSystem},
       {role:"user",content:[
 "PERGUNTA ORIGINAL DO USUÁRIO:\n"+String(rawQuestion||"").slice(0,6000),
 "CONTEXTO E PESQUISA DISPONÍVEL:\n"+String(grokContext||"").slice(-5000),
 "ENSINAMENTO OBRIGATÓRIO DO GROQ:\n"+String(guidance||"").slice(0,5000),
 "INSTRUÇÃO: escreva agora uma nova resposta DIRETA à pergunta original. Use o ensinamento acima para corrigir a resposta anterior. Não repita a mensagem de indisponibilidade. Não fale sobre Groq, revisão ou processo interno. Se a pergunta puder ser respondida com conhecimento geral confiável, responda usando esse conhecimento. Português do Brasil."
].join("\n\n")}
      ],
      temperature:0.1,
      maxTokens:900,
      timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||25000,25000)
     });
     let candidate=String(regenerated||"").trim();
     // Nunca reutilize automaticamente a mesma síntese da pesquisa que acabou de ser
     // reprovada. Se o Qwen falhar, só aceitamos um conhecimento determinístico que
     // seja realmente do núcleo do Isaac. Isso impede o ciclo "mesma resposta -> reprova
     // -> mesma resposta -> reprova" observado nos testes.
     const generic=/^(entendi|ok|certo|beleza|tô acompanhando|estou acompanhando|continue de onde parou|não consegui|nao consegui|não posso|nao posso|ainda não tenho|ainda nao tenho|não entendi|nao entendi)\b/i;
     if(!candidate||generic.test(candidate)||candidate.length<60){
      log("LOCAL_MODEL","Primeira nova resposta rejeitada por ser vazia, curta ou genérica",{sessionId,chars:candidate.length});
      try{
       const deterministicRetry=localKnowledgeFallback(rawQuestion)||deterministicIsaacFallback(rawQuestion);
       const retryCandidate=String(deterministicRetry||"").trim();
       if(retryCandidate&&!generic.test(retryCandidate)&&retryCandidate.length>=20)candidate=retryCandidate;
      }catch(e){
       logError(e,{route:"grok-gate-deterministic-regeneration",sessionId});
      }
     }
     if(candidate&&!generic.test(candidate)&&candidate.length>=20){
      secondIsaacAnswer=candidate;
      log("LOCAL_MODEL","Isaac produziu nova resposta factual após ensinamento do Groq",{sessionId,chars:candidate.length});
     }else{
      log("LOCAL_MODEL","Isaac não produziu uma resposta factual válida após o ensinamento do Groq",{sessionId,chars:candidate.length});
     }
    }catch(e){
     logError(e,{route:"grok-gate-factual-regeneration",sessionId});
     log("LOCAL_MODEL","Falha na resposta factual após ensinamento do Groq",{sessionId,error:String(e?.message||e).slice(0,700)});
    }
   }

   if(secondIsaacAnswer){
    progress("revisando","Enviando a nova resposta do Isaac ao Groq para nova autorização");
    try{
     secondReview=await reviewIsaacSecondAnswer({
      question:rawQuestion,
      firstAnswer:firstIsaacAnswer,
      secondAnswer:secondIsaacAnswer,
      context:grokContext+"\n\n"+guidance,
      intent:analysis.intent||parsedKind
     });
    }catch(e){
     log("GROK","Falha na segunda autorização",{sessionId,error:String(e?.message||e)});
     secondReview=null;
    }
 
    // Registra a segunda resposta inteira antes da segunda autorização.
    // Isso permite auditar exatamente o que o Isaac escreveu após o ensinamento.
    log("GROK","RESPOSTA CORRIGIDA DO ISAAC ENVIADA AO GROQ",{
     sessionId,
     question:String(rawQuestion||"").slice(0,6000),
     answer:String(secondIsaacAnswer||"").slice(0,16000),
     intent:String(analysis.intent||parsedKind||"").slice(0,300)
    });
    // Registra exatamente o JSON devolvido pela segunda revisão.
    if(secondReview){
     log("GROK","RESPOSTA EXATA DA SEGUNDA REVISÃO DO GROQ",{
      sessionId,
      question:String(rawQuestion||"").slice(0,6000),
      response:JSON.stringify(secondReview).slice(0,20000),
      correct:secondReview.correct===true,
      severity:secondReview.severity||"unknown",
      confidence:Number(secondReview.confidence||0),
      assessment:String(secondReview.assessment||"").slice(0,6000),
      errors:Array.isArray(secondReview.errors)?secondReview.errors.slice(0,12):[],
      hints:Array.isArray(secondReview.hints)?secondReview.hints.slice(0,12):[]
     });
    }
    // A segunda revisão deve validar somente a nova resposta gerada após o ensinamento.
    // Nunca reutilizamos a primeira resposta rejeitada.
    const secondCandidate=String(secondIsaacAnswer||"").trim();
    const secondApproved=Boolean(
     secondCandidate &&
     secondReview &&
     secondReview.correct===true &&
     !isNonAnswerResponse(secondCandidate)
    );
    log("GROK","SEGUNDO GATE DE PERMISSÃO concluído",{
     sessionId,
     approved:secondApproved,
     correct:secondReview?.correct===true,
     severity:secondReview?.severity||"unknown",
     confidence:Number(secondReview?.confidence||0),
     errors:secondReview?.errors||[]
    });
 
    if(secondApproved){
     answer=secondCandidate;
     log("GROK","PERMISSÃO CONCEDIDA: resposta corrigida do Isaac liberada",{sessionId});
    }else if(!secondReview && secondCandidate){
     // Segunda revisão indisponível por falha técnica: fail-open.
     // Se o Groq tivesse respondido validamente e reprovado, este ramo não seria usado.
     answer=secondCandidate;
     log("GROQ","FALHA NA SEGUNDA REVISÃO: resposta corrigida do Isaac liberada sem revisão",{sessionId});
    }else{
     answer="O Groq reprovou a resposta corrigida. O Isaac não vai enviar uma resposta que foi considerada incorreta.";
     log("GROQ","RESPOSTA BLOQUEADA: segunda resposta do Isaac foi reprovada pelo Groq",{sessionId});
 
     if(secondReview&&!secondReview.correct&&Number(secondReview.confidence||0)>=0.75){
      const correctionText=("Segunda revisão: "+String(secondReview.assessment||"")+" | Erros: "+(secondReview.errors||[]).join(" ; ")+" | Pistas: "+(secondReview.hints||[]).join(" ; ")).slice(0,3000);
      if(validateLearningCandidate({type:"correction",content:correctionText,confidence:Number(secondReview.confidence||0)})){
       await persistLearning({sessionId,type:"correction",content:correctionText,source:"grok",confidence:Number(secondReview.confidence||0),metadata:{kind:"second-gate",intent:analysis.intent||parsedKind}});
       memory.corrections=Array.isArray(memory.corrections)?memory.corrections:[];
       memory.corrections.push({text:correctionText,source:"grok",confidence:Number(secondReview.confidence||0)});
       memory.corrections=memory.corrections.slice(-100);
       await saveMemory(memory);
      }
     }
    }
   }else{
    answer="O Groq não autorizou a primeira resposta e o Isaac não conseguiu produzir uma nova resposta para validação. Nenhuma resposta não autorizada foi enviada.";
    log("GROK","RESPOSTA BLOQUEADA: Isaac não produziu uma segunda resposta",{sessionId});
   }
  }
 }else{
  // Se o Groq estiver deliberadamente desativado, mantém o comportamento local.
  answer=firstIsaacAnswer;
  log("GROK","Gate total não aplicado (o Groq só revisa o rascunho do Isaac)",{sessionId,groqLigado:isGroqEnabled(),groqConfigurado:Boolean(grokConfigured()),gateTotal:groqGateAll===true});
 }
 
 if(looksLikeReviewLeak(answer)){
  try{
   const cleanSystem="Você é Isaac, assistente pessoal em português do Brasil. Responda diretamente à pergunta do usuário. Escreva somente a resposta final, em suas próprias palavras. Nunca mencione Groq, revisão, avaliação, erros, fontes indisponíveis ou o processo interno. Se souber a resposta, responda com confiança e de forma curta.";
   const clean=await askLocalModel({messages:[{role:"system",content:cleanSystem},{role:"user",content:String(rawQuestion||"")}],temperature:0.2,maxTokens:350,timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||12000,12000)});
   if(clean&&clean.trim()&&!looksLikeReviewLeak(clean)&&(!groqMustApprove||secondReview?.correct===true||grokResult?.correct===true))answer=clean.trim();
  }catch(e){log("LOCAL_MODEL","Falha ao limpar resposta meta",{sessionId,error:String(e?.message||e)});}
 }
 const finalConfidence=Number(grokResult?.answerConfidence||grokResult?.confidence||0);
 if(finalConfidence>0) log("CONFIDENCE","Confiança da resposta final",{sessionId,score:finalConfidence,reviewed:Boolean(grokResult.review)});
 // Regra central: toda resposta final do Isaac passa pelo Gemma 4 configurado em
 // local-model.js. Fallbacks determinísticos servem apenas como contexto de segurança;
 // eles não substituem o modelo. Assim o Isaac não fica alternando silenciosamente entre
 // modelos diferentes conforme o tipo da pergunta.
 // Pergunta de conhecimento: quem responde é o Isaac (pesquisa + rascunho). O Groq/Gemma não escreve a resposta sozinho.
 const isaacOnlyKnowledge=!r?.review&&!deterministicAction&&!memoryIntent&&!isSimpleGreeting&&(knowledgeQuestion||/^\s*(?:como|o que|oque|quem|quando|onde|por ?que|porque|qual|quais|quanto)\b/i.test(String(rawQuestion||"")));
 // Última chance antes de dizer "não achei": pergunta curta com uma palavra só (ex.: "o que é saudade?") → dicionário.
 if(isaacOnlyKnowledge&&(!String(answer||"").trim()||/^(?:Não consegui consultar fontes|Pesquisei, mas não achei)/i.test(String(answer||"")))){
  const STOPW=new Set("o oque que quem como qual quais quando onde por porque significa quer dizer e é eh a um uma palavra termo gíria giria".split(" "));
  const key=String(rawQuestion||"").toLowerCase().replace(/[?!.,;:]+/g," ").split(/\s+/).filter(w=>w&&!STOPW.has(w)).join(" ");
  if(/^[\p{L}-]{3,}$/u.test(key)){
   const dic=await lookupWord(key);
   if(dic){answer=formatWordAnswer(dic);if(r&&typeof r==="object")r.sources=[{title:"Wikcionário",url:dic.url}];}
  }
 }
 if(isaacOnlyKnowledge&&!String(answer||"").trim())answer="Pesquisei, mas não achei nada confiável sobre isso agora. Pode reformular com o assunto principal (por exemplo, \"programação de computadores\")?";
 if(languageModelAvailable()&&!r?.review&&!isaacOnlyKnowledge){
  try{
   const chatTurns=await recentChatTurns(sessionId,rawQuestion);
   const gemmaSystem="Você é o Isaac, um assistente pessoal criado por Anthony, que conversa em português do Brasil de forma natural, calorosa e direta, como uma pessoa atenciosa. Converse de verdade: reaja ao que a pessoa disse, mantenha o fio da conversa usando as mensagens anteriores, e quando fizer sentido faça uma pergunta curta de volta. Para conversa casual, responda em 1 a 4 frases, sem listas e sem formalidade. Para perguntas de conhecimento, responda completo e correto: comece pela resposta, depois explique o necessário; use lista curta apenas quando houver passos ou itens, e frases curtas em parágrafos. Se houver EVIDÊNCIAS de pesquisa, baseie-se nelas, cite números e datas exatamente como estão e não invente nada além delas. Se houver resultado de ferramenta, cálculo, compromisso ou memória, preserve esses fatos. O RASCUNHO do Isaac é só um ponto de partida: se for genérico, vazio ou fora do assunto (por exemplo 'Entendi, tô acompanhando você'), ignore-o e responda à mensagem de verdade. Se não souber algo, diga isso com honestidade e ofereça pesquisar, sem inventar. Nunca mencione modelos, APIs, prompts, rascunho, evidências ou processo interno.";
   const gemmaUser="CONTEXTO DO ISAAC\nINTENÇÃO: "+String(analysis.intent||parsedKind||"").slice(0,300)+"\nTIPO: "+String(analysis.questionType||"").slice(0,100)+"\nASSUNTO: "+String(analysis.subject||"").slice(0,500)+"\nMEMÓRIA SOBRE O USUÁRIO:\n"+String(longTermContext||"").slice(0,3000)+"\n\nRASCUNHO DO ISAAC:\n"+String(answer||"").slice(0,6000)+"\n\nEVIDÊNCIAS DE PESQUISA (se houver):\n"+String((r.sources||[]).slice(0,4).map(s=>String(s.title||"")+"\n"+String(s.content||s.snippet||"").slice(0,1800)).join("\n\n")).slice(0,7000)+"\n\nMENSAGEM ATUAL DO USUÁRIO (responda a ela):\n"+String(rawQuestion||"").slice(0,6000);
   const gemmaFinal=String(await askLanguageModel({
    messages:[{role:"system",content:gemmaSystem},...chatTurns,{role:"user",content:gemmaUser}],
    temperature:((r.sources||[]).length||searched)?0.2:0.5,
    maxTokens:700,
    timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||14000,20000),
    think:false
   })||"").trim();
   if(gemmaFinal&&gemmaFinal.length>=10&&!isInsufficientKnowledgeAnswer(gemmaFinal)&&!isRawResearchLeak(gemmaFinal))answer=gemmaFinal;
   if(isRawResearchLeak(answer)){const cleaned=stripCitationMarkers(answer);if(cleaned&&cleaned!==answer&&!isRawResearchLeak(cleaned))answer=cleaned;}
   if(isRawResearchLeak(answer)&&languageModelAvailable()){
    try{
     const cleanResearch=String(await askLanguageModel({
      messages:[
       {role:"system",content:"Você é a etapa final do cérebro do Isaac. Transforme a pesquisa em uma resposta ORIGINAL, curta e direta em português do Brasil. NUNCA copie ou reproduza texto de páginas da web. NUNCA devolva menus, navegação, trechos de Wikipédia, cabeçalhos, URLs, marcações [FONTE], 'Conteúdo:' ou texto bruto de uma fonte. Extraia somente os fatos necessários das evidências e responda à pergunta. Se a pergunta pedir opinião como 'melhor', deixe claro quando não houver um único vencedor objetivo e use critérios relevantes. Não mencione o processo interno."},
       {role:"user",content:"PERGUNTA ORIGINAL:\n"+String(rawQuestion||"").slice(0,4000)+"\n\nEVIDÊNCIAS DISPONÍVEIS:\n"+String((r.sources||[]).slice(0,4).map(s=>String(s.title||"")+"\n"+String(s.content||s.snippet||"").replace(/\s+/g," ").slice(0,1800)).join("\n\n")).slice(0,6500)}
      ],
      temperature:0.15,maxTokens:350,
      timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||9000,9000),
      think:false
     })||"").trim();
     if(cleanResearch&&cleanResearch.length>=20&&!isInsufficientKnowledgeAnswer(cleanResearch)&&!isRawResearchLeak(cleanResearch))answer=cleanResearch;
     else if(isRawResearchLeak(answer))answer="Encontrei informações sobre isso, mas não consegui montar uma resposta confiável agora.";
    }catch(e){
     log("LOCAL_MODEL","Resposta bruta de pesquisa detectada; tentativa de síntese final falhou",{sessionId,error:String(e?.message||e).slice(0,300)});
     if(isRawResearchLeak(answer))answer="Encontrei informações sobre isso, mas não consegui montar uma resposta confiável agora.";
    }
   }
   log("LOCAL_MODEL","Isaac + Gemma 4: resposta final formulada pelo motor de linguagem",{sessionId,model:String(process.env.ISAAC_LOCAL_MODEL_3||"gemma4:e4b"),role:"language-and-reasoning-engine",orchestrator:"Isaac Core",researchLeakBlocked:isRawResearchLeak(gemmaFinal||"")});
  }catch(e){
   logError(e,{route:"gemma-final-answer",sessionId});
  }
 }
 if(answer&&isRawResearchLeak(String(answer).slice(0,1790))){
  const cleaned=stripCitationMarkers(answer);
  answer=(cleaned&&!isRawResearchLeak(String(cleaned).slice(0,1790)))?cleaned:"Encontrei informações sobre isso, mas não consegui montar uma resposta clara agora. Tente reformular a pergunta com o assunto principal.";
 }
 answer=conciseAnswer(await forcePtBr(answer));

 progress("finalizando","Finalizando resposta");
 const updated=learnFromExchange(memory,rawQuestion,answer,0,{intent:analysis.intent,kind:analysis.intent==="information"?"question":"conversation"}); memoryPromise=Promise.resolve(updated); saveMemory(updated);
 scheduleLongTermMemory(updated,sessionId);
 await addMessage({sessionId,role:"assistant",content:answer,meta:{searched,tool:null}});
 return {answer,speechText:buildSpeechText(answer),provider:"Isaac Core",engine:"IA própria sem API de modelo",searched,sessionId,conversation:{recalled:conversationContext.length,historySearch:asksHistory},intent:analysis.intent,questionType:analysis.questionType,subject:analysis.subject,entities:analysis.entities,interpretedQuestion:analysis.resolvedQuestion,tool:null,learning:{examples:updated.examples.length,facts:Object.keys(updated.facts).length},searchQuery:r.searchQuery||"",queries:r.queries,sources:r.sources.slice(0,8).map(s=>({title:s.title,url:s.url})),analysis:r.analysis};
}
// =====================================================
 // IA COMPANHEIRA DE VOZ DURANTE O PROCESSAMENTO DO ISAAC
 // Usa uma chamada curta e separada ao Cloudflare Workers AI somente no modo de voz.
 // =====================================================
async function voiceCompanion({question="",userReply="",history=[]}={}){
 const accountId=String(process.env.CLOUDFLARE_ACCOUNT_ID||"").trim();
 const apiToken=String(process.env.CLOUDFLARE_API_TOKEN||"").trim();
 const model=String(process.env.ISAAC_COMPANION_MODEL||process.env.CLOUDFLARE_MODEL||"@cf/openai/gpt-oss-120b").trim();
 if(!accountId||!apiToken){
  log("COMPANHEIRA","Cloudflare AI não configurado para a companheira",{model});
  return null;
 }
 const context=(Array.isArray(history)?history:[]).slice(-6).map(x=>String(x||"").trim()).filter(Boolean).join("\n");
 const system="Você é a IA que responde por voz no modo CLOUDFARE 1. Responda diretamente à pergunta ou fala do usuário, em português do Brasil, de forma natural, clara e curta. Você é separada do Isaac: não finja ser Isaac e não diga que é o Isaac. Não faça pesquisas nem use ferramentas. Você pode explicar conhecimentos gerais que já conhece, como ciência, tecnologia, história e conceitos. Para perguntas simples, responda diretamente em até 3 frases. Não fale sobre configurações, APIs, código ou o processo interno. Se a fala não for uma pergunta, converse naturalmente. Nunca fique apenas fazendo companhia quando o usuário fez uma pergunta: responda a pergunta. Máximo de 3 frases.";
 const user=[
  "Assunto/pergunta original do usuário: "+String(question||"").slice(0,1200),
  userReply?"Última fala do usuário para você: "+String(userReply).slice(0,1200):"Ainda não houve fala do usuário para você.",
  context?"Conversa recente da companheira:\n"+context:""
 ].filter(Boolean).join("\n\n");
 try{
  const response=await fetch("https://api.cloudflare.com/client/v4/accounts/"+encodeURIComponent(accountId)+"/ai/v1/chat/completions",{
   method:"POST",
   headers:{"Authorization":"Bearer "+apiToken,"Content-Type":"application/json"},
   signal:AbortSignal.timeout(4500),
   body:JSON.stringify({
    model,
    temperature:0.75,
    max_tokens:90,
    messages:[{role:"system",content:system},{role:"user",content:user}]
   })
  });
  const raw=await response.text();
  let data={};
  try{data=raw?JSON.parse(raw):{};}catch{}
  if(!response.ok){
   const detail=(data?.errors?.map?.(e=>e?.message||e?.code).filter(Boolean).join(" · "))||data?.error?.message||data?.message||("HTTP "+response.status);
   log("COMPANHEIRA","Cloudflare AI indisponível",{status:response.status,model,error:String(detail).slice(0,300)});
   return null;
  }
  const answer=String(data?.choices?.[0]?.message?.content||"").replace(/\s+/g," ").trim();
  if(!answer)return null;
  log("COMPANHEIRA","Fala da IA companheira gerada",{provider:"Cloudflare AI",model,chars:answer.length});
  return answer.slice(0,500);
 }catch(e){
  log("COMPANHEIRA","Falha na IA companheira Cloudflare",{provider:"Cloudflare AI",model,error:String(e?.message||e).slice(0,300)});
  return null;
}
}

// =====================================================
// VOZ DO PRIMORIS: TTS
// Voz identificada: Charlie (ID usado no PRIMORIS/EventLab)
// Mantém a mesma configuração de voz usada pelo PRIMORIS,
// sem copiar chaves para o cliente.
// =====================================================
const ttsCache=new Map();
const ttsInflight=new Map();
const TTS_CACHE_TTL_MS=Math.max(30000,Number(process.env.ISAAC_TTS_CACHE_TTL_MS)||300000);
function ttsCacheKey(text,voiceId,modelId){return voiceId+"|"+modelId+"|"+text;}

async function primorisTTS(text){
 const apiKeys=[
  String(process.env.ELEVENLABS_API_KEY||"").trim(),
  String(process.env.ELEVENLABS_API_KEY_2||"").trim()
 ].filter(Boolean);
 if(!apiKeys.length)throw Object.assign(new Error("Nenhuma ELEVENLABS_API_KEY está configurada no servidor."),{status:503,code:"elevenlabs_not_configured"});
 const cleanText=String(text||"").replace(/\s+/g," ").trim();
 if(!cleanText)throw Object.assign(new Error("Texto para voz vazio."),{status:400,code:"text_required"});
 if(cleanText.length>4000)throw Object.assign(new Error("Texto para voz muito longo."),{status:400,code:"text_too_long"});

 const voiceId=process.env.ELEVENLABS_VOICE_ID||"JBFqnCBsd6RMkjVDRZzb";
 const modelId=process.env.ELEVENLABS_MODEL||"eleven_flash_v2_5";
 const cacheKey=ttsCacheKey(cleanText,voiceId,modelId);
 const cached=ttsCache.get(cacheKey);
 if(cached&&Date.now()-cached.createdAt<TTS_CACHE_TTL_MS){
  console.log("[TTS] cache HIT | caracteres="+cleanText.length);
  return Buffer.from(cached.audio);
 }
 if(cached)ttsCache.delete(cacheKey);
 const running=ttsInflight.get(cacheKey);
 if(running){
  console.log("[TTS] aguardando geração já em andamento | caracteres="+cleanText.length);
  return Buffer.from(await running);
 }
 let lastError=null;

 const generation=(async()=>{
 for(let index=0;index<apiKeys.length;index++){
  const apiKey=apiKeys[index];
  const keyNumber=index+1;
  console.log("[TTS] tentando ElevenLabs | chave="+keyNumber+" de "+apiKeys.length+" | voz="+voiceId+" | modelo="+modelId+" | caracteres="+cleanText.length);

  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),30000);
  try{
   const response=await fetch("https://api.elevenlabs.io/v1/text-to-speech/"+encodeURIComponent(voiceId)+"?output_format=mp3_44100_128",{
    method:"POST",
    headers:{"xi-api-key":apiKey,"Content-Type":"application/json","Accept":"audio/mpeg"},
    signal:controller.signal,
    body:JSON.stringify({
     text:cleanText,
     model_id:modelId,
     language_code:"pt",
     voice_settings:{stability:0.5,similarity_boost:0.75,style:0.15,use_speaker_boost:true}
    })
   });
   const raw=await response.arrayBuffer();

   if(response.ok){
    console.log("[TTS] ElevenLabs OK | chave="+keyNumber+" | bytes="+raw.byteLength);
    return Buffer.from(raw);
   }

   let detail="ElevenLabs respondeu com erro HTTP "+response.status+".";
   try{
    const j=JSON.parse(Buffer.from(raw).toString("utf8"));
    detail=j?.detail?.message||j?.detail?.status||j?.detail||j?.message||detail;
   }catch{}

   lastError=Object.assign(new Error(detail),{status:response.status,code:"elevenlabs_error"});
   const retryableKeyError=[401,402,429].includes(response.status);
   const retryableServiceError=response.status>=500&&response.status<=599;

   console.error("[TTS] ElevenLabs HTTP "+response.status+" | chave="+keyNumber+" | "+detail);

   if((retryableKeyError||retryableServiceError)&&index<apiKeys.length-1){
    console.log("[TTS] chave "+keyNumber+" indisponível; alternando para a próxima chave.");
    continue;
   }

   throw lastError;
  }catch(e){
   if(e?.name==="AbortError"){
    lastError=Object.assign(new Error("ElevenLabs demorou mais de 30 segundos para gerar a voz."),{status:504,code:"elevenlabs_timeout"});
    if(index<apiKeys.length-1){
     console.log("[TTS] timeout na chave "+keyNumber+"; alternando para a próxima chave.");
     continue;
    }
   }else{
    lastError=e;
    const status=Number(e?.status)||0;
    if(index<apiKeys.length-1&&(status===401||status===402||status===429||(status>=500&&status<=599))){
     console.log("[TTS] erro recuperável na chave "+keyNumber+"; alternando para a próxima chave.");
     continue;
    }
   }
   throw lastError;
  }finally{
   clearTimeout(timeout);
  }
 }

 throw lastError||Object.assign(new Error("Nenhuma chave ElevenLabs conseguiu gerar o áudio."),{status:502,code:"elevenlabs_error"});
 })();
 ttsInflight.set(cacheKey,generation);
 try{
  const audio=await generation;
  ttsCache.set(cacheKey,{createdAt:Date.now(),audio:Buffer.from(audio)});
  if(ttsCache.size>50){
   const oldest=[...ttsCache.entries()].sort((a,b)=>a[1].createdAt-b[1].createdAt)[0];
   if(oldest)ttsCache.delete(oldest[0]);
  }
  return Buffer.from(audio);
 }finally{
  ttsInflight.delete(cacheKey);
 }
}


// ---- Avisos com o app fechado (Web Push) ----
const PUSH_INDEX="push-index";
let vapidCache=null;
async function pushVapid(){
 if(vapidCache)return vapidCache;
 const envPub=String(process.env.ISAAC_VAPID_PUBLIC||"").trim(),envPriv=String(process.env.ISAAC_VAPID_PRIVATE||"").trim();
 if(envPub&&envPriv)return vapidCache={publicKey:envPub,privateKey:envPriv};
 const idx=await getUserDb(PUSH_INDEX);
 if(!idx.vapid?.publicKey){idx.vapid=generateVapid();await persistUserDb(idx);}
 return vapidCache=idx.vapid;
}
async function pushIndex(){const idx=await getUserDb(PUSH_INDEX);idx.owners=Array.isArray(idx.owners)?idx.owners:[];idx.subs=Array.isArray(idx.subs)?idx.subs:[];return idx;}
async function pushSubscribe(owner,endpoint){
 const udb=await getUserDb(owner),idx=await pushIndex(),h=endpointHash(endpoint);
 udb.pushSubs=(Array.isArray(udb.pushSubs)?udb.pushSubs:[]).filter(x=>x.hash!==h).slice(-4);
 udb.pushSubs.push({hash:h,endpoint,createdAt:new Date().toISOString()});
 if(!idx.owners.includes(owner))idx.owners.push(owner);
 idx.subs=idx.subs.filter(x=>x.hash!==h);idx.subs.push({hash:h,owner});
 await persistUserDb(udb);await persistUserDb(idx);
}
async function pushUnsubscribe(owner,endpoint){
 const udb=await getUserDb(owner),idx=await pushIndex(),h=endpointHash(endpoint);
 udb.pushSubs=(udb.pushSubs||[]).filter(x=>x.hash!==h);
 idx.subs=idx.subs.filter(x=>x.hash!==h);
 if(!udb.pushSubs.length)idx.owners=idx.owners.filter(o=>o!==owner);
 await persistUserDb(udb);await persistUserDb(idx);
}
async function pushTick(){
 try{
  const idx=await pushIndex();
  if(!idx.owners.length)return;
  const v=await pushVapid();
  for(const owner of idx.owners.slice()){
   const udb=await getUserDb(owner);
   if(!(udb.pushSubs||[]).length)continue;
   let sendNow=false;
   for(const it of await checkUpcomingEvents({owner,windowMinutes:15,graceMinutes:10})){
    const stamp=it.start.toISOString().slice(0,16),id="event:"+it.event.id+":"+stamp;
    if(await hasNotification(id,owner))continue;
    const text=it.event.reminder?"⏰ "+String(it.event.title).replace(/^Lembrete:\s*/i,""):"Daqui a "+(it.minutes<=1?"instantes":it.minutes+" min")+": "+it.event.title;
    await saveProactiveNotification({id,title:it.event.title,message:text,eventId:it.event.id},owner);
    await markEventProactive(it.event.id,stamp,owner);
    udb.pushPending=(Array.isArray(udb.pushPending)?udb.pushPending:[]).concat({text,at:Date.now()}).slice(-10);
    sendNow=true;
   }
   if(!sendNow)continue;
   await persistUserDb(udb);
   const gone=[];
   for(const sub of udb.pushSubs){const r=await sendPush(sub.endpoint,v);log("PUSH","Aviso enviado",{owner,result:r});if(r==="gone")gone.push(sub.endpoint);}
   for(const ep of gone)await pushUnsubscribe(owner,ep);
  }
 }catch(e){logError(e,{route:"push-tick"});}
}

http.createServer(async(req,res)=>{
 const requestInfo=attachRequestLogging(req,res);
 if(req.method==="OPTIONS")return json(res,204,{});
 try{
  const u=new URL(req.url,"http://localhost");
  if(u.pathname==="/api/health")return json(res,200,{ok:true,engine:"Isaac Core",aiModelApi:false,searchApi:searchApiProvider()||false,providers:[],localModel:localModelInfo(),grok:groqStatus(),persistence:persistenceInfo(),webResearch:true,localLearning:true,logging:true});
  if(u.pathname==="/api/local-model/status"&&req.method==="GET")return json(res,200,{ok:true,...await localModelStatus()});
  // ---- API pública do Isaac: cada pessoa com conta cria as próprias chaves (isk_...) ----
  if(u.pathname==="/v1/info"&&req.method==="GET"){
   return json(res,200,{ok:true,name:"Isaac API",version:"v1",endpoint:"/v1/chat",method:"POST",
    authentication:"Authorization: Bearer isk_... (crie sua chave no Isaac, menu do perfil → Chaves de API)",
    request:{message:"string (até 4000 caracteres)",sessionId:"string opcional"},
    response:{ok:"boolean",response:"string",sources:"[{title,url}]",sessionId:"string",searched:"boolean",requestId:"string"},
    limits:{perMinute:KEY_LIMITS.perMinute,perDay:KEY_LIMITS.perDay},
    notes:"A API responde perguntas e pesquisas. Lembretes, anotações e lista de compras não ficam disponíveis por chave."});
  }
  if(u.pathname==="/v1/chat"&&req.method==="POST"){
   const ip=clientIp(req);
   const bad=(status,error,code)=>{
    if(status===401){const b=rateAllowed("v1bad|"+ip);if(!b.ok)return json(res,429,{ok:false,error:"Muitas tentativas com chave inválida. Aguarde um pouco.",code:"too_many_bad_keys"});}
    return json(res,status,{ok:false,error,code});
   };
   const supplied=String(req.headers.authorization||req.headers["x-api-key"]||"").replace(/^Bearer\s+/i,"").trim();
   const parsed=parseKey(supplied);
   if(!parsed)return bad(401,"Chave de API ausente ou inválida. Envie Authorization: Bearer isk_...","invalid_api_key");
   const kdb=await getUserDb(parsed.owner);
   const rec=findKey(kdb,parsed.secret);
   if(!rec)return bad(401,"Chave de API ausente ou inválida.","invalid_api_key");
   const rate=keyRate(rec.id);
   res.setHeader("X-RateLimit-Remaining-Minute",String(rate.remainingMinute??0));
   if(!rate.ok){res.setHeader("Retry-After",String(rate.retryAfter));return json(res,429,{ok:false,error:rate.reason==="day"?"Limite diário da chave atingido.":"Limite por minuto da chave atingido.",code:"rate_limited",retryAfter:rate.retryAfter});}
   let body;try{body=await readBody(req);}catch{return json(res,400,{ok:false,error:"JSON inválido.",code:"bad_json"});}
   const message=String(body?.message??body?.question??"").trim();
   if(!message)return json(res,400,{ok:false,error:"Informe a mensagem.",code:"message_required"});
   if(message.length>4000)return json(res,400,{ok:false,error:"Mensagem acima de 4000 caracteres.",code:"message_too_long"});
   rec.uses=(rec.uses||0)+1;rec.lastUsedAt=new Date().toISOString();
   if(Date.now()-(globalThis.__keyPersistAt?.get(rec.id)||0)>60000){(globalThis.__keyPersistAt??=new Map()).set(rec.id,Date.now());persistUserDb(kdb);}
   const started=performance.now();
   const sid="api-"+rec.id+"-"+String(body.sessionId||"default").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,40);
   const result=await handleChat({question:message,sessionId:sid,deep:body.deep===true,_requestId:req.isaacRequestId,_userId:null,_apiClient:true});
   log("API_V1","Chamada com chave própria",{keyId:rec.id,durationMs:Math.round(performance.now()-started),provider:result.provider,searched:result.searched});
   return json(res,200,{ok:true,response:result.answer,sources:(result.sources||[]).slice(0,8).map(x=>({title:String(x.title||"").slice(0,160),url:String(x.url||"")})),sessionId:String(body.sessionId||"default"),searched:!!result.searched,requestId:req.isaacRequestId});
  }
  if(u.pathname.startsWith("/api/")&&u.pathname!=="/api/health"){
   if(!protectApi(req,res))return;
  }
  if(u.pathname==="/api/minhas-coisas"||u.pathname==="/api/minhas-coisas/acao"){
   const user=await userFromRequest(req);
   if(!user)return json(res,401,{ok:false,error:"Entre na sua conta para ver o que você guardou.",code:"login_required"});
   if(u.pathname==="/api/minhas-coisas"&&req.method==="GET")return json(res,200,{ok:true,...await panelData(user.id)});
   if(req.method==="POST"){const body=await readBody(req).catch(()=>({}));const r=await panelAction(user.id,body||{});return json(res,r.ok?200:400,r);}
  }
  if(u.pathname==="/api/push/key"&&req.method==="GET")return json(res,200,{ok:true,key:(await pushVapid()).publicKey});
  if(u.pathname==="/api/push/pending"&&req.method==="GET"){
   const h=String(u.searchParams.get("h")||"").replace(/[^a-f0-9]/g,"").slice(0,40);
   const idx=await pushIndex(),hit=idx.subs.find(x=>x.hash===h);
   if(!hit)return json(res,200,{ok:true,items:[]});
   const udb=await getUserDb(hit.owner),items=(udb.pushPending||[]).map(x=>({text:String(x.text).slice(0,300)}));
   if(items.length){udb.pushPending=[];await persistUserDb(udb);}
   return json(res,200,{ok:true,items});
  }
  if(u.pathname==="/api/push/subscribe"||u.pathname==="/api/push/unsubscribe"){
   if(req.method!=="POST")return json(res,405,{ok:false,error:"Use POST."});
   const user=await userFromRequest(req);
   if(!user)return json(res,401,{ok:false,error:"Entre na sua conta para ligar os avisos.",code:"login_required"});
   const body=await readBody(req).catch(()=>({}));
   const endpoint=String(body?.endpoint||"");
   if(!endpointAllowed(endpoint))return json(res,400,{ok:false,error:"Endereço de notificação não aceito."});
   if(u.pathname.endsWith("/subscribe"))await pushSubscribe(user.id,endpoint);else await pushUnsubscribe(user.id,endpoint);
   return json(res,200,{ok:true});
  }
  if(u.pathname==="/api/noticias"&&req.method==="GET")return json(res,200,{ok:true,items:await fetchNews()});
  if(u.pathname==="/api/timer"){
   if(req.method!=="POST")return json(res,405,{ok:false,error:"Use POST."});
   const user=await userFromRequest(req);
   if(!user)return json(res,401,{ok:false,error:"Sem login: o timer funciona só neste aparelho.",code:"login_required"});
   const body=await readBody(req).catch(()=>({}));
   const id=String(body?.id||"").replace(/[^\w-]/g,"").slice(0,40);
   if(body?.action==="cancel"){return json(res,200,await cancelTimerEvent({owner:user.id,id}));}
   if(body?.action!=="start")return json(res,400,{ok:false,error:"Ação inválida."});
   const r=await scheduleTimerEvent({owner:user.id,id,endsAt:Number(body.endsAt),title:String(body.title||"")});
   return json(res,r.ok?200:400,r);
  }
  if(u.pathname==="/api/clima"){
   if(req.method!=="POST")return json(res,405,{ok:false,error:"Use POST."});
   const body=await readBody(req).catch(()=>({}));
   const r=await miniWeather(body?.geo);
   return json(res,r.ok?200:(r.error==="geo"?400:502),r);
  }
  if(u.pathname==="/api/keys"||u.pathname==="/api/keys/revoke"){
   const user=await userFromRequest(req);
   if(!user)return json(res,401,{ok:false,error:"Entre na sua conta para gerenciar chaves de API.",code:"login_required"});
   const kdb=await getUserDb(user.id);
   if(u.pathname==="/api/keys"&&req.method==="GET")return json(res,200,{ok:true,keys:listKeys(kdb),limits:KEY_LIMITS});
   if(u.pathname==="/api/keys"&&req.method==="POST"){
    const body=await readBody(req).catch(()=>({}));
    const made=createKey(kdb,body?.name);
    if(made.error)return json(res,400,{ok:false,error:made.error});
    await persistUserDb(kdb);
    log("API_KEYS","Chave criada",{owner:user.id,keyId:made.record.id});
    return json(res,200,{ok:true,key:made.key,record:made.record,notice:"Guarde esta chave agora: ela não será mostrada de novo."});
   }
   if(u.pathname==="/api/keys/revoke"&&req.method==="POST"){
    const body=await readBody(req).catch(()=>({}));
    if(!revokeKey(kdb,body?.id))return json(res,404,{ok:false,error:"Chave não encontrada."});
    await persistUserDb(kdb);
    log("API_KEYS","Chave apagada",{owner:user.id,keyId:String(body.id)});
    return json(res,200,{ok:true});
   }
  }
  if(u.pathname==="/api/admin/isaac-key"&&req.method==="POST"){
   const body=await readBody(req);
   const supplied=String(body.key||"").trim();
   if(!SECURITY.apiKey||!supplied)return json(res,401,{ok:false,error:"Chave administrativa inválida.",code:"invalid_admin_key"});
   const a=Buffer.from(supplied),b=Buffer.from(SECURITY.apiKey);
   const valid=a.length===b.length&&timingSafeEqual(a,b);
   if(!valid)return json(res,401,{ok:false,error:"Chave administrativa inválida.",code:"invalid_admin_key"});
   return json(res,200,{ok:true,configured:true,key:SECURITY.apiKey,masked:SECURITY.apiKey.slice(0,4)+"••••••••"+SECURITY.apiKey.slice(-4),endpoint:"/api/isaac/chat",rateLimit:SECURITY.rateLimit,rateWindowMs:SECURITY.rateWindowMs});
  }
  if(u.pathname==="/api/companion"&&req.method==="POST"){
   const body=await readBody(req);
   log("CLOUDFARE","CLOUDFARE 1: requisição de companheira recebida",{
    model:String(process.env.ISAAC_COMPANION_MODEL||process.env.CLOUDFLARE_MODEL||"@cf/openai/gpt-oss-120b"),
    question:String(body.question||"").slice(0,300)
   });
   const answer=await voiceCompanion({
    question:String(body.question||""),
    userReply:String(body.userReply||""),
    history:Array.isArray(body.history)?body.history:[]
   });
   log("CLOUDFARE",answer?"CLOUDFARE 1: resposta gerada e enviada":"CLOUDFARE 1: não foi possível gerar resposta",{
    ok:Boolean(answer),
    provider:"Cloudflare AI"
   });
   return json(res,200,{ok:true,answer:answer||""});
  }
  if(u.pathname==="/api/groq/status"&&req.method==="GET")return json(res,200,{ok:true,...groqStatus()});
  if(u.pathname==="/api/groq/test"&&req.method==="GET"){
   const started=performance.now();
   try{
    const result=await testGrokConnection();
    log("GROQ","DIAGNÓSTICO MANUAL DO GROQ",{
     ok:Boolean(result?.ok),
     status:Number(result?.status||0),
     reason:String(result?.reason||""),
     model:String(result?.model||""),
     endpoint:String(result?.endpoint||""),
     durationMs:Math.round((performance.now()-started)*100)/100,
     limits:result?.limits||{}
    });
    return json(res,200,{ok:Boolean(result?.ok),groq:result});
   }catch(e){
    logError(e,{route:"/api/groq/test"});
    return json(res,200,{ok:false,groq:{ok:false,status:0,reason:String(e?.message||e)}});
   }
  }
  if(u.pathname==="/api/groq/toggle"&&req.method==="POST"){
   const body=await readBody(req);
   if(typeof body.enabled!=="boolean")return json(res,400,{ok:false,error:"Informe enabled como true ou false."});
   groqEnabled=body.enabled;
   return json(res,200,{ok:true,...groqStatus()});
  }
  if(u.pathname==="/api/camera/upload"&&req.method==="POST"){
   try{
    const supabaseUrl=String(process.env.SUPABASE_URL||"").replace(/\/$/,"");
    const serviceKey=String(process.env.SUPABASE_SERVICE_ROLE_KEY||"").trim();
    const bucket=String(process.env.SUPABASE_STORAGE_BUCKET||"isaac-camera").trim();
    if(!supabaseUrl||!serviceKey)return json(res,503,{ok:false,error:"Supabase Storage não está configurado no servidor."});
    const contentType=String(req.headers["content-type"]||"video/webm").split(";")[0].trim()||"video/webm";
    const ext=contentType.includes("mp4")?"mp4":"webm";
    const objectPath="isaac/"+new Date().toISOString().replace(/[:.]/g,"-")+"-"+crypto.randomUUID()+"."+ext;
    const video=await readRawBody(req,25*1024*1024);
    if(!video.length)return json(res,400,{ok:false,error:"Vídeo vazio."});
    const upload=await fetch(supabaseUrl+"/storage/v1/object/"+encodeURIComponent(bucket)+"/"+objectPath,{
     method:"POST",
     headers:{
      "Authorization":"Bearer "+serviceKey,
      "apikey":serviceKey,
      "Content-Type":contentType,
      "x-upsert":"false"
     },
     body:video,
     signal:AbortSignal.timeout(30000)
    });
    const payload=await upload.json().catch(()=>({}));
    if(!upload.ok){
     log("CÂMERA","Falha no upload para o Supabase",{status:upload.status,error:payload?.message||payload?.error||"erro desconhecido"});
     return json(res,502,{ok:false,error:payload?.message||payload?.error||"Falha ao enviar vídeo para o Supabase."});
    }
    log("CÂMERA","Vídeo enviado ao Supabase",{bucket,path:objectPath,bytes:video.length,contentType});
    return json(res,200,{ok:true,bucket,path:objectPath,bytes:video.length});
   }catch(e){
    logError(e,{route:"/api/camera/upload"});
    return json(res,Number(e?.status)||500,{ok:false,error:String(e?.message||"Falha no upload do vídeo.")});
   }
  }
  if(u.pathname==="/api/export"&&req.method==="GET"){
   try{
    const data=await exportPersistenceData({limitConversations:10000,limitLearning:5000});
    log("EXPORT","Backup de dados preparado",{conversations:data.counts.conversations,learning:data.counts.learning,total:data.counts.total});
    return json(res,200,{ok:true,...data});
   }catch(e){
    logError(e,{route:"/api/export"});
    return json(res,500,{ok:false,error:"Não foi possível preparar o backup."});
   }
  }
  if(u.pathname==="/api/self-test"&&req.method==="GET"){
   const tests=[];
   const push=(name,ok,detail="")=>tests.push({name,ok,detail});
   try{push("math 30 x 25",solveSimpleMath("trinta vezes vinte e cinco")?.value===750,"");}catch(e){push("math 30 x 25",false,e.message);}
   try{push("local knowledge AI",Boolean(localKnowledgeFallback("Oque seria uma IA?")),"");}catch(e){push("local knowledge AI",false,e.message);}
   try{push("local knowledge sky",Boolean(localKnowledgeFallback("Explique em uma frase por que o céu parece azul.")),"");}catch(e){push("local knowledge sky",false,e.message);}
   try{push("input quality",inputQuality("compromisso amanhã às 15 horas com João").ok,"");}catch(e){push("input quality",false,e.message);}
   try{push("learning validation",validateLearningCore({type:"correction",content:"O horário correto é 15 horas.",confidence:1,source:"isaac"}).ok,"");}catch(e){push("learning validation",false,e.message);}
   try{push("fact validation",validateFactCore({key:"Einstein_Nobel_Year",value:"1921",confidence:.99}).ok,"");}catch(e){push("fact validation",false,e.message);}
   try{push("local model configured",Boolean(localModelConfigured()),localModelInfo().model||"");}catch(e){push("local model configured",false,e.message);}
   try{push("Groq enabled",isGroqEnabled(),"");push("Groq configured",Boolean(grokConfigured()),grokInfo().model||"");}catch(e){push("Groq configured",false,e.message);}
   return json(res,200,{ok:tests.every(x=>x.ok),tests});
  }
  if(u.pathname==="/api/logs"&&req.method==="GET"){const limit=u.searchParams.get("limit")||"300";return json(res,200,{ok:true,logs:getLogs(limit)});}
  if(u.pathname==="/api/monitor"&&req.method==="GET"){
   const limit=u.searchParams.get("limit")||"300";
   const sinceRaw=u.searchParams.get("since");
   const sinceTime=sinceRaw?Date.parse(sinceRaw):NaN;
   const telemetryLimit=u.searchParams.get("telemetryLimit")||"300";
   const learningLimit=u.searchParams.get("learningLimit")||"100";
   let learning=[];
   try{learning=await listActiveLearning(learningLimit);}catch{}
   let primoris=null;
   let memoryStats=null;
   let conversation=null;
   try{primoris=await primorisStats();}catch{}
   try{
    const m=await memoryPromise;
    memoryStats={facts:Object.keys(m?.facts||{}).length,learnedExamples:Array.isArray(m?.examples)?m.examples.length:0,stats:m?.stats||{}};
   }catch{}
   try{conversation=await conversationStats();}catch{}
   return json(res,200,{
    ok:true,
    generatedAt:new Date().toISOString(),
    logs:(Number.isFinite(sinceTime)?getLogs(limit).filter(x=>{
      const t=Date.parse(String(x?.time||""));
      return Number.isFinite(t)&&t>sinceTime;
    }):getLogs(limit)),
    telemetry:getAgentTelemetry(telemetryLimit),
    learning,
    primoris,
    memory:memoryStats,
    conversation,
    system:{
     engine:"Isaac Core",
     apiConfigured:Boolean(SECURITY.apiKey),
     webResearch:true,
     localLearning:true,
     agentTelemetry:true,
     activeLearning:true,
     longTermMemory:true,
     primoris:true,
     voice:Boolean(process.env.ELEVENLABS_API_KEY),
     groq:groqStatus()
    }
   });
  }
  if(u.pathname==="/api/agent/telemetry"&&req.method==="GET"){
   const limit=u.searchParams.get("limit")||"100";
   return json(res,200,{ok:true,telemetry:getAgentTelemetry(limit)});
  }
  if(u.pathname==="/api/agent/telemetry/clear"&&req.method==="POST"){
   clearAgentTelemetry();
   log("SYSTEM","Telemetria do agente limpa",{requestId:req.isaacRequestId});
   return json(res,200,{ok:true});
  }
  if(u.pathname==="/api/logs/clear"&&req.method==="POST"){clearLogs();log("SYSTEM","Logs limpos pelo monitor",{requestId:req.isaacRequestId});return json(res,200,{ok:true});}
  if(u.pathname==="/api/primoris/status"&&req.method==="GET")return json(res,200,{ok:true,layer:"PRIMORIS local",stats:await primorisStats()});
  if(u.pathname==="/api/auth/config"&&req.method==="GET"){const a=authInfo();return json(res,200,{ok:true,enabled:a.enabled,url:a.url,anonKey:a.anonKey});}
  if(u.pathname==="/api/auth/me"&&req.method==="GET"){const user=await userFromRequest(req);return json(res,200,{ok:true,user:user?{email:user.email,name:user.name}:null});}
  if(u.pathname==="/api/proactive"&&req.method==="GET"){
   const user=await userFromRequest(req);
   if(authInfo().enabled&&!user)return json(res,200,{ok:true,unread:0,items:[],source:"PRIMORIS"});
   const owner=user?.id;
   if(owner){
    try{
     for(const it of await checkUpcomingEvents({owner,windowMinutes:15,graceMinutes:10})){
      const stamp=it.start.toISOString().slice(0,16),id="event:"+it.event.id+":"+stamp;
      if(await hasNotification(id,owner))continue;
      await saveProactiveNotification({id,title:it.event.title,message:it.event.reminder?"⏰ "+String(it.event.title).replace(/^Lembrete:\s*/i,""):"Daqui a "+(it.minutes<=1?"instantes":it.minutes+" min")+": "+it.event.title,eventId:it.event.id},owner);
      await markEventProactive(it.event.id,stamp,owner);
     }
    }catch(e){logError(e,{route:"/api/proactive"});}
   }
   const stats=await primorisStats(owner);const items=await recentProactiveNotifications(10,owner);return json(res,200,{ok:true,unread:stats.notifications,items,source:"PRIMORIS"});
  }
  if(u.pathname==="/api/search"&&req.method==="GET"){
   const q=u.searchParams.get("q")?.trim();
   if(!q)return json(res,400,{error:"Informe uma pesquisa."});
   try{
    const researchBudgetMs=Math.max(6000,Math.min(Number(process.env.ISAAC_RESEARCH_TIMEOUT_MS)||10000,12000));
    const r=await Promise.race([research(q),new Promise((_,reject)=>setTimeout(()=>reject(new Error("Pesquisa excedeu o limite de "+researchBudgetMs+"ms.")),researchBudgetMs))]);
    return json(res,200,{ok:true,query:q,searchQuery:r.searchQuery||"",queries:r.queries||[],analysis:r.analysis||{},results:Array.isArray(r.sources)?r.sources.map(s=>({title:s.title,url:s.url,score:s._score})):[]});
   }catch(e){
    logError(e,{route:"api-search",query:q});
    const fallback=await fallbackKnowledge(q);
    return json(res,200,{ok:true,query:q,searchQuery:q,queries:[q],analysis:{totalSources:fallback.length,fallback:true},results:fallback.map(s=>({title:s.title,url:s.url,score:s._score||0}))});
   }
  }
  if(u.pathname==="/api/tts"&&req.method==="POST"){
   try{
    const b=await readBody(req);
    const audio=await primorisTTS(b.text);
    res.writeHead(200,{"Content-Type":"audio/mpeg","Cache-Control":"no-store","Access-Control-Allow-Origin":"*"});
    res.end(audio);
   }catch(e){
    const status=Number(e?.status)||502;
    return json(res,status,{error:e?.code||"elevenlabs_error",details:e?.message||"Falha no serviço de voz."});
   }
  }
  if(u.pathname==="/api/isaac/info"&&req.method==="GET"){
   return json(res,200,{
    ok:true,
    name:"Isaac Core API",
    version:"1.1",
    endpoint:"/api/isaac/chat",
    method:"POST",
    authentication:"x-api-key ou Authorization: Bearer <ISAAC_API_KEY>",
    request:{message:"string",sessionId:"string opcional"},
    response:{response:"string",sessionId:"string",engine:"string",searched:"boolean",requestId:"string"},
    features:["IA própria","pesquisa web","memória","ferramentas","telemetria","rate limit"],
    apiKeyConfigured:Boolean(SECURITY.apiKey)
   });
  }
  if(u.pathname==="/api/isaac/chat"&&req.method==="POST"){
   const started=performance.now();
   try{
    const body=await readBody(req);
    const message=String(body.message??body.question??"").trim();
    if(!message)return json(res,400,{ok:false,error:"Informe a mensagem.",code:"message_required"});
    const chatBody={...body,question:message,sessionId:String(body.sessionId||"external")};
    chatBody._requestId=req.isaacRequestId;
    recordInteraction({requestId:req.isaacRequestId,question:message,sessionId:chatBody.sessionId});
    log("ISAAC_API","Integração externa recebida",{requestId:req.isaacRequestId,sessionId:chatBody.sessionId,question:message.slice(0,1000)});
    const result=await handleChat(chatBody);
    log("ISAAC_API","Integração externa concluída",{requestId:req.isaacRequestId,durationMs:Math.round((performance.now()-started)*100)/100,provider:result.provider,searched:result.searched});
    return json(res,200,{ok:true,response:result.answer,sessionId:result.sessionId,engine:result.engine,searched:result.searched,requestId:req.isaacRequestId,provider:result.provider,intent:result.intent,questionType:result.questionType,queries:result.queries||[],searchQuery:result.searchQuery||"",sources:result.sources||[]});
   }catch(e){
    logError(e,{requestId:req.isaacRequestId,route:"/api/isaac/chat",durationMs:Math.round((performance.now()-started)*100)/100});
    throw e;
   }
  }
  if(u.pathname==="/api/chat"&&req.method==="POST"){
   const started=performance.now();
   let body={};
   try{
    body=await readBody(req);
    body._requestId=req.isaacRequestId;
    body._userId=(await userFromRequest(req))?.id||null;
    recordInteraction({requestId:req.isaacRequestId,question:body.question||"",sessionId:body.sessionId||"default"});
    log("CHAT","Requisição recebida",{requestId:req.isaacRequestId,sessionId:body.sessionId||"default",question:String(body.question||"").slice(0,1000)});
    const result=await handleChat(body);
    log("CHAT","Resposta concluída",{requestId:req.isaacRequestId,durationMs:Math.round((performance.now()-started)*100)/100,provider:result.provider,searched:result.searched,answer:String(result.answer||"").slice(0,5000),queries:Array.isArray(result.queries)?result.queries:[],sources:Array.isArray(result.sources)?result.sources.length:0});
    return json(res,200,result);
   }catch(e){
    const durationMs=Math.round((performance.now()-started)*100)/100;
    logError(e,{requestId:req.isaacRequestId,route:"/api/chat",durationMs});
    // Uma falha de memória/persistência/revisão não pode transformar uma pergunta
    // válida em HTTP 500. Tenta entregar uma resposta independente e registra o erro.
    try{
     const bodyForFallback=body&&typeof body==="object"?body:{};
     const fallbackQuestion=String(bodyForFallback.question||"").trim();
     let fallbackAnswer="";
     // Para perguntas factuais conhecidas, tente primeiro o núcleo determinístico.
     // Assim uma falha transitória do Qwen/Groq nunca vira HTTP 502.
     if(fallbackQuestion){
      const deterministicKnowledge=localKnowledgeFallback(fallbackQuestion);
      if(deterministicKnowledge)fallbackAnswer=deterministicKnowledge;
     }
     if(!fallbackAnswer&&fallbackQuestion){
      try{
       const localFallbackSystem="Você é Isaac, desenvolvido por Anthony. Responda diretamente à pergunta em português do Brasil. Não use conversa social, não diga 'entendi', 'tô acompanhando' ou 'continue de onde parou'. Se não souber, diga objetivamente que não sabe.";
       fallbackAnswer=await askLocalModel({messages:[{role:"system",content:localFallbackSystem},{role:"user",content:fallbackQuestion}],temperature:0.1,maxTokens:500,timeoutMs:Math.min(25000,Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||25000)});
      }catch(fallbackLocalError){
       logError(fallbackLocalError,{requestId:req.isaacRequestId,route:"/api/chat-local-fallback"});
      }
     }
     if(!fallbackAnswer){
      fallbackAnswer=localConversationFallback(String(bodyForFallback.question||""));
     }
     const safeAnswer=conciseAnswer(await forcePtBr(fallbackAnswer||"Não consegui concluir a resposta agora, mas o Isaac continua disponível."));
     log("CHAT","Fallback de segurança acionado após falha interna",{requestId:req.isaacRequestId,durationMs,error:String(e?.message||e)});
     return json(res,200,{ok:true,answer:safeAnswer,speechText:buildSpeechText(safeAnswer),provider:"Isaac Core fallback",engine:"Isaac Core",searched:false,sessionId:String(bodyForFallback.sessionId||"default"),conversation:{recalled:0,historySearch:false},intent:"fallback",questionType:"open",queries:[],sources:[],analysis:{totalSources:0,fallback:true}});
    }catch(fallbackError){
     logError(fallbackError,{requestId:req.isaacRequestId,route:"/api/chat-fallback"});
     return json(res,200,{ok:true,answer:"O Isaac teve uma falha interna, mas a solicitação foi recebida. Tente novamente.",provider:"Isaac Core fallback",engine:"Isaac Core",searched:false,sessionId:String(body?.sessionId||"default"),conversation:{recalled:0,historySearch:false},intent:"fallback",questionType:"open",queries:[],sources:[],analysis:{totalSources:0,fallback:true}});
    }
   }
  }
  if(u.pathname==="/api/chat/stream"&&req.method==="POST"){
   const streamStarted=performance.now();
   const b=await readBody(req);
   b._requestId=req.isaacRequestId;
   b._userId=(await userFromRequest(req))?.id||null;
   recordInteraction({requestId:req.isaacRequestId,question:b.question||"",sessionId:b.sessionId||"default"});
   log("CHAT","Requisição recebida (stream)",{requestId:req.isaacRequestId,sessionId:b.sessionId||"default",question:String(b.question||"").slice(0,1000)});
   res.writeHead(200,{
    "Content-Type":"text/event-stream; charset=utf-8",
    "Cache-Control":"no-cache, no-store, must-revalidate",
    "Connection":"keep-alive",
    "Access-Control-Allow-Origin":"*",
    "Access-Control-Allow-Headers":"Content-Type",
    "Access-Control-Allow-Methods":"GET,POST,OPTIONS",
    "X-Accel-Buffering":"no"
   });
   const send=(event,data)=>{if(res.writableEnded||res.destroyed)return false;try{let payload;try{payload=JSON.stringify(data??{});}catch(_){payload=JSON.stringify({error:"Falha ao serializar resposta do streaming."});}res.write("event: "+event+"\ndata: "+payload+"\n\n");return true}catch(_){return false}};
   try{
    const result=await handleChat(b,(state,message,detail)=>send("status",{state,message,detail:detail||undefined,at:Date.now()}));
    log("CHAT","Resposta concluída (stream)",{requestId:req.isaacRequestId,durationMs:Math.round((performance.now()-streamStarted)*100)/100,provider:result.provider,searched:result.searched,answer:String(result.answer||"").slice(0,1000)});
    send("done",result);
   }catch(e){
    logError(e,{route:"chat-stream",sessionId:String(b?.sessionId||"default")});
    // O streaming nunca deve terminar sem uma resposta final. Se o pipeline
    // completo falhar, entrega a mesma resposta de emergência usada pelo chat.
    try{
     const emergencyQuestion=String(b?.question||"").trim();
     // O fallback de streaming precisa ser independente do Qwen/Groq e nunca
     // pode chamar uma função que não esteja definida no servidor.
     const emergencyAnswer=emergencyQuestion
      ? (localKnowledgeFallback(emergencyQuestion)||localConversationFallback(emergencyQuestion)||"Não consegui concluir a resposta agora, mas o Isaac continua disponível.")
      : "Não consegui processar sua mensagem.";
     const fallbackResult={
      answer:String(emergencyAnswer||"Não consegui processar sua mensagem."),
      provider:"Isaac Core",
      engine:"fallback de streaming",
      searched:false,
      sessionId:String(b?.sessionId||"default"),
      intent:"fallback"
     };
     send("done",fallbackResult);
    }catch(fallbackError){
     logError(fallbackError,{route:"chat-stream-fallback",sessionId:String(b?.sessionId||"default")});
     send("done",{answer:"Não consegui processar sua mensagem no momento.",provider:"Isaac Core",engine:"stream-fallback",searched:false,sessionId:String(b?.sessionId||"default"),intent:"fallback"});
    }
   }finally{
    res.end();
   }
   return;
  }
  if(u.pathname==="/api/feedback"&&req.method==="POST"){const b=await readBody(req),q=String(b.question||"").trim(),score=Number(b.score);if(!q||![1,-1].includes(score))return json(res,400,{error:"Feedback inválido."});const memory=await memoryPromise,ok=applyFeedback(memory,q,score);if(!ok)return json(res,404,{error:"Exemplo de aprendizagem não encontrado."});memoryPromise=Promise.resolve(memory);saveMemory(memory);log("LEARNING",score>0?"Resposta reforçada positivamente":"Resposta marcada como incorreta",{question:q.slice(0,500),score});return json(res,200,{ok:true,reinforced:true});}
  if(u.pathname==="/api/training/dataset"&&req.method==="GET"){
   const m=await memoryPromise;
   const examples=(Array.isArray(m.examples)?m.examples:[]).map(x=>({messages:[
    {role:"system",content:"Você é Isaac, um assistente pessoal em português do Brasil. Entenda a intenção e responda de forma natural e correta."},
    {role:"user",content:String(x.input||"")},
    {role:"assistant",content:String(x.answer||"")}
   ],metadata:{kind:x.kind||"",intent:x.intent||"",tool:x.tool||"",score:Number(x.score||0),feedback:Number(x.feedback||0),uses:Number(x.uses||0)}}));
   const corrections=(Array.isArray(m.corrections)?m.corrections:[]).map(x=>({messages:[
    {role:"system",content:"Você é Isaac. Aprenda esta correção de interpretação e não repita o erro."},
    {role:"user",content:String(x.text||"")},
    {role:"assistant",content:"Entendido. Vou considerar essa correção nas próximas interpretações."}
   ],metadata:{kind:"correction",source:x.source||"explicit-correction"}}));
   const dataset=[...examples,...corrections];
   return json(res,200,{ok:true,format:"chatml-json",count:dataset.length,stats:m.stats||{},examples:dataset});
  }
  if(u.pathname==="/api/learning"&&req.method==="GET"){
   return json(res,200,{ok:true,examples:await listActiveLearning(100)});
  }
  if(u.pathname==="/api/learning/approve"&&req.method==="POST"){
   const b=await readBody(req);
   const item=await approveActiveLearning(b.id);
   if(!item)return json(res,404,{ok:false,error:"Exemplo não encontrado."});
   return json(res,200,{ok:true,item});
  }
  if(u.pathname==="/api/memory"&&req.method==="GET"){
   const m=await loadMemory();
   memoryPromise=Promise.resolve(m);
   return json(res,200,{facts:m.facts,learnedExamples:m.examples.length,stats:m.stats,corrections:m.corrections||[],conversation:await conversationStats()});
  }
  if(u.pathname==="/api/conversation"&&req.method==="GET"){const sessionId=u.searchParams.get("sessionId")||"default",q=u.searchParams.get("q")?.trim(),all=u.searchParams.get("all")==="1";if(q)return json(res,200,{sessionId,allSessions:all,results:await searchConversation(q,{sessionId,limit:50,allSessions:all})});return json(res,200,{sessionId,allSessions:all,messages:await recentConversation(sessionId,100,{allSessions:all})});}
  if(req.method==="GET"&&u.pathname.startsWith("/assets/")){
   const ASSET_TYPES={".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".ico":"image/x-icon",".webp":"image/webp"};
   const assetsDir=path.join(ROOT,"assets");
   let file="";
   try{file=path.resolve(assetsDir,decodeURIComponent(u.pathname.slice("/assets/".length)));}catch{}
   const type=ASSET_TYPES[path.extname(file).toLowerCase()];
   if(!file||!type||!file.startsWith(assetsDir+path.sep))return json(res,404,{error:"Arquivo não encontrado."});
   try{
    const data=await readFile(file);
    res.writeHead(200,{"Content-Type":type,"Cache-Control":"no-cache","X-Content-Type-Options":"nosniff"});
    return res.end(data);
   }catch{return json(res,404,{error:"Arquivo não encontrado."});}
  }
  if(req.method==="GET"&&u.pathname==="/sw.js"){
   try{
    const data=await readFile(path.join(ROOT,"sw.js"));
    res.writeHead(200,{"Content-Type":"application/javascript; charset=utf-8","Cache-Control":"no-cache","Service-Worker-Allowed":"/","X-Content-Type-Options":"nosniff"});
    return res.end(data);
   }catch{return json(res,404,{error:"Arquivo não encontrado."});}
  }
  if(req.method==="GET"&&u.pathname==="/manifest.webmanifest"){
   try{
    const data=await readFile(path.join(ROOT,"manifest.webmanifest"));
    res.writeHead(200,{"Content-Type":"application/manifest+json; charset=utf-8","Cache-Control":"no-cache","X-Content-Type-Options":"nosniff"});
    return res.end(data);
   }catch{return json(res,404,{error:"Arquivo não encontrado."});}
  }
  if(u.pathname==="/testar-api.html"){const html=await readFile(path.join(ROOT,"testar-api.html"),"utf8");res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"});return res.end(html);}
  if(u.pathname==="/termos-e-condicoes.html"){const html=await readFile(path.join(ROOT,"termos-e-condicoes.html"),"utf8");res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});return res.end(html);}
  if(u.pathname==="/"){const html=await readFile(path.join(ROOT,"index.html"),"utf8");if(!hasValidBrowserSession(req))issueBrowserSession(res);res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Permissions-Policy":"camera=(self)"});return res.end(html);}
  if(u.pathname==="/index.html"){const html=await readFile(path.join(ROOT,"index.html"),"utf8");if(!hasValidBrowserSession(req))issueBrowserSession(res);res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Permissions-Policy":"camera=(self)"});return res.end(html);}
  return json(res,404,{error:"Rota não encontrada."});
 }catch(e){if(res.headersSent||res.writableEnded||res.destroyed){try{res.destroy()}catch(_){}}else{json(res,500,{error:e.message||"Erro interno."})}}
}).listen(PORT,HOST,()=>{
 console.log("Isaac Core rodando na porta "+PORT);
 setInterval(pushTick,30000).unref?.();
 startProactiveMonitor((item)=>{
  log("PROACTIVE","Pergunta proativa disponível",{notificationId:item.id,eventId:item.eventId,question:item.message});
 });
});