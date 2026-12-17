const GROQ_CLIENT_REVISION="2026-12-16-groq-teaching-normalization-v2";
const DEFAULT_MODEL="openai/gpt-oss-120b";
const DEFAULT_BASE_URL="https://api.groq.com/openai/v1/chat/completions";

function enabled(){
 return String(process.env.ISAAC_GROK_ENABLED||"true").toLowerCase()!=="false"&&!!String(process.env.GROQ_API_KEY||"").trim();
}
function model(){return String(process.env.ISAAC_GROK_MODEL||process.env.GROQ_MODEL||DEFAULT_MODEL).trim();}
function baseUrl(){return String(process.env.GROQ_BASE_URL||DEFAULT_BASE_URL).trim().replace(/\/$/,"");}
function extractText(data){
 const c=data?.choices?.[0]?.message?.content;
 if(typeof c==="string")return c.trim();
 if(c&&typeof c==="object"&&!Array.isArray(c))return JSON.stringify(c);
 if(Array.isArray(c))return c.map(x=>{
  if(typeof x==="string")return x;
  if(typeof x?.text==="string")return x.text;
  if(typeof x?.content==="string")return x.content;
  return "";
 }).filter(Boolean).join("\n").trim();
 const outputText=data?.choices?.[0]?.message?.output_text;
 if(typeof outputText==="string")return outputText.trim();
 return "";
}
function cleanJson(text){
 const raw=String(text||"").trim();
 const start=raw.indexOf("{"),end=raw.lastIndexOf("}");
 if(start<0||end<=start)return null;
 try{return JSON.parse(raw.slice(start,end+1));}catch{return null;}
}

function safeLog(message,data={}){
 try{
  const logger=globalThis?.logger;
  if(logger?.info) logger.info(message,data);
  else if(logger?.log) logger.log(message,data);
 }catch{}
 try{
  if(typeof console?.log==="function") console.log("[GROQ] "+String(message),data);
 }catch{}
}

async function groqRequest({messages,maxTokens=900,temperature=0.2,timeoutMs=15000,responseSchema=null}={}){
 if(!enabled()) return {ok:false,status:0,error:"Groq desativado ou GROQ_API_KEY ausente.",raw:"",limits:{}};
 const inputTimeout=Math.max(3000,Number(timeoutMs)||15000);
 const input=Array.isArray(messages)?messages:[];
 const folded=[];
 let combinedSystem="";
 for(const m of input){
  const role=String(m?.role||"user");
  const content=String(m?.content??"");
  if(role==="system") combinedSystem+=(combinedSystem?"\n\n":"")+content;
  else folded.push({role,content});
 }
 if(combinedSystem){
  const firstUser=folded.findIndex(x=>x.role==="user");
  if(firstUser>=0) folded[firstUser].content=combinedSystem+"\n\n"+folded[firstUser].content;
  else folded.unshift({role:"user",content:combinedSystem});
 }
 const payload={
  model:model(),
  messages:folded,
  temperature:Number.isFinite(Number(temperature))?Number(temperature):0.2,
  max_completion_tokens:Math.max(1,Number(maxTokens)||900),
  reasoning_effort:"low",
  // GPT-OSS 20B/120B não aceita reasoning_format.
  // Nesses modelos, include_reasoning controla se o raciocínio é devolvido.
  include_reasoning:false,
  response_format:responseSchema
   ? {type:"json_schema",json_schema:{name:"isaac_gate",strict:true,schema:responseSchema}}
   : {type:"json_object"}
 };
 const headers={
  "Content-Type":"application/json",
  "Authorization":"Bearer "+String(process.env.GROQ_API_KEY||"").trim()
 };
 let last={status:0,error:"",raw:"",limits:{}};
 for(let attempt=0;attempt<2;attempt++){
  const controller=new AbortController();
  const timeoutId=setTimeout(()=>controller.abort(),inputTimeout);
  try{
   safeLog("REQUISIÇÃO ENVIADA AO GROQ",{model:model(),attempt:attempt+1,maxCompletionTokens:payload.max_completion_tokens,timeoutMs:inputTimeout});
   let response;
   try{
    response=await fetch(baseUrl(),{method:"POST",headers,signal:controller.signal,body:JSON.stringify(payload)});
   }catch(e){
    last={status:0,error:e?.name==="AbortError"?"Timeout do Groq":String(e?.message||e),raw:"",limits:{}};
    safeLog("ERRO DE REDE DO GROQ",{error:last.error,model:model()});
    if(attempt===0) continue;
    return{ok:false,...last};
   }
   const raw=await response.text();
   const limits={};
   for(const [k,v] of response.headers.entries()){
    if(k.startsWith("x-ratelimit-")||k==="retry-after") limits[k]=v;
   }
   last={status:response.status,error:response.ok?"":raw.slice(0,2000),raw,limits};
   safeLog("RESULTADO HTTP DO GROQ",{status:response.status,model:model(),limits});
   if(response.ok){
    let completionMeta={};
    try{
     const parsedMeta=JSON.parse(raw||"{}");
     const choice=parsedMeta?.choices?.[0];
     completionMeta={
      finishReason:choice?.finish_reason||"",
      contentChars:String(choice?.message?.content||"").length,
      hasContent:Boolean(choice?.message?.content),
      hasReasoning:Boolean(choice?.message?.reasoning),
      usage:parsedMeta?.usage||null
     };
    }catch{}
    safeLog("RESPOSTA BRUTA DO GROQ RECEBIDA",{status:response.status,bytes:raw.length,...completionMeta});
    return{ok:true,status:response.status,raw,limits,completionMeta};
   }
   let errorMessage=raw.slice(0,2000);
   try{
    const parsedError=JSON.parse(raw);
    errorMessage=String(parsedError?.error?.message||parsedError?.message||errorMessage);
   }catch{}
   safeLog("GROQ ERRO HTTP",{
    status:response.status,
    message:errorMessage,
    model:model(),
    limits
   });
   if(response.status===400 && payload.response_format){
    delete payload.response_format;
    safeLog("GROQ 400: repetindo sem response_format",{model:model()});
    attempt--;
    continue;
   }
   if((response.status===429||response.status>=500)&&attempt===0){
    const wait=Math.min(2000,Math.max(250,Number(response.headers.get("retry-after"))*1000||500));
    await new Promise(resolve=>setTimeout(resolve,wait));
    continue;
   }
   return{ok:false,...last};
  }finally{
   clearTimeout(timeoutId);
  }
 }
 return{ok:false,...last};
}

export async function testGrokConnection(){
 if(!enabled())return{ok:false,status:0,reason:"Groq desativado ou GROQ_API_KEY ausente.",model:model(),endpoint:baseUrl(),clientRevision:GROQ_CLIENT_REVISION};
 const result=await groqRequest({
  timeoutMs:10000,
  maxTokens:120,
  temperature:0,
  messages:[
   {role:"system",content:'Responda SOMENTE JSON válido: {"ok":true,"message":"teste"}.'},
   {role:"user",content:"Teste de conexão do Isaac."}
  ]
 });
 if(!result.ok)return{ok:false,status:result.status,reason:result.error||("HTTP "+result.status),model:model(),endpoint:baseUrl(),limits:result.limits||{},clientRevision:GROQ_CLIENT_REVISION};
 const data=(()=>{try{return JSON.parse(result.raw||"{}");}catch{return null;}})();
 const parsed=cleanJson(extractText(data));
 return{ok:Boolean(parsed?.ok===true),status:result.status,reason:parsed?"":"Groq respondeu, mas o JSON do teste é inválido.",model:model(),endpoint:baseUrl(),limits:result.limits||{},clientRevision:GROQ_CLIENT_REVISION};
}

export function grokConfigured(){return enabled();}
export function grokInfo(){return{configured:enabled(),model:model(),baseUrl:baseUrl(),provider:"groq",clientRevision:GROQ_CLIENT_REVISION};}
export async function reviewGrokAnswer({question,answer="",context="",intent="",sources=0}={}) {
 if(!enabled()||!String(answer||"").trim())return{approved:true,answer:String(answer||""),confidence:0};
 const schema={
  type:"object",additionalProperties:false,
  properties:{
   approved:{type:"boolean"},
   answer:{type:"string"},
   confidence:{type:"number"},
   issues:{type:"array",items:{type:"string"}}
  },
  required:["approved","answer","confidence","issues"]
 };
 const result=await groqRequest({
  timeoutMs:Number(process.env.ISAAC_GROK_REVIEW_TIMEOUT_MS)||15000,
  maxTokens:700,temperature:0,responseSchema:schema,
  messages:[
   {role:"system",content:"Você é o revisor final do Isaac. O assistente é ISAAC, desenvolvido por Anthony. Revise a resposta já produzida. Corrija erros claros, não invente informação, preserve nomes, datas e números apoiados pelo contexto e mantenha português do Brasil. Retorne somente o JSON solicitado."},
   {role:"user",content:"PERGUNTA:\n"+String(question||"").slice(0,5000)+"\n\nRESPOSTA:\n"+String(answer||"").slice(0,5000)+"\n\nCONTEXTO:\n"+String(context||"").slice(-7000)+"\n\nINTENÇÃO:"+String(intent||"")+"\nFONTES:"+String(sources||0)}
  ]
 });
 if(!result.ok){
  safeLog("REVISÃO DO GROQ INDISPONÍVEL",{status:result.status,error:result.error||"",limits:result.limits||{}});
  return{approved:true,answer:String(answer||""),confidence:0,groqUnavailable:true};
 }
 try{
  const data=JSON.parse(result.raw||"{}"),parsed=cleanJson(extractText(data));
  if(!parsed||typeof parsed.answer!=="string")return{approved:true,answer:String(answer||""),confidence:0,groqUnavailable:true};
  return{approved:parsed.approved!==false,answer:parsed.answer.trim()||String(answer||""),confidence:Math.max(0,Math.min(1,Number(parsed.confidence)||0)),issues:Array.isArray(parsed.issues)?parsed.issues.slice(0,8):[]};
 }catch{
  return{approved:true,answer:String(answer||""),confidence:0,groqUnavailable:true};
 }
}

export async function reviewIsaacSecondAnswer({question,firstAnswer,secondAnswer,context="",intent=""}={}) {
 if(!enabled()||!String(secondAnswer||"").trim())return{correct:true,confidence:0,assessment:"",errors:[],hints:[]};
 const schema={
  type:"object",additionalProperties:false,
  properties:{
   correct:{type:"boolean"},
   severity:{type:"string",enum:["none","minor","critical"]},
   confidence:{type:"number"},
   assessment:{type:"string"},
   errors:{type:"array",items:{type:"string"}},
   hints:{type:"array",items:{type:"string"}}
  },
  required:["correct","severity","confidence","assessment","errors","hints"]
 };
 const result=await groqRequest({
  timeoutMs:Number(process.env.ISAAC_GROK_REVIEW_TIMEOUT_MS)||12000,
  maxTokens:450,temperature:0,responseSchema:schema,
  messages:[
   {role:"system",content:"Você é o professor/revisor do Isaac. Avalie SOMENTE a segunda resposta depois da primeira orientação. severity=minor para estilo, gramática ou pequena omissão que não muda a resposta. severity=critical somente quando muda sentido, conclusão, fato importante, nome, data, número, cálculo, identidade ou torna a resposta enganosa. Erros minor NÃO interrompem o Isaac. Retorne somente JSON válido."},
   {role:"user",content:"PERGUNTA:\n"+String(question||"").slice(0,5000)+"\n\nPRIMEIRA RESPOSTA:\n"+String(firstAnswer||"").slice(0,5000)+"\n\nSEGUNDA RESPOSTA:\n"+String(secondAnswer||"").slice(0,5000)+"\n\nCONTEXTO:\n"+String(context||"").slice(-6000)+"\n\nINTENÇÃO:"+String(intent||"")}
  ]
 });
 if(!result.ok)return{correct:true,confidence:0,assessment:"",errors:[],hints:[],groqUnavailable:true};
 try{
  const data=JSON.parse(result.raw||"{}"),parsed=cleanJson(extractText(data));
  if(!parsed)return{correct:true,confidence:0,assessment:"",errors:[],hints:[],groqUnavailable:true};
  return{
   correct:parsed.correct===true,
   severity:["none","minor","critical"].includes(String(parsed.severity||"").toLowerCase())?String(parsed.severity).toLowerCase():(parsed.correct===true?"none":"critical"),
   confidence:Math.max(0,Math.min(1,Number(parsed.confidence)||0)),
   assessment:String(parsed.assessment||"").trim(),
   errors:Array.isArray(parsed.errors)?parsed.errors.map(x=>String(x||"").trim()).filter(Boolean).slice(0,5):[],
   hints:Array.isArray(parsed.hints)?parsed.hints.map(x=>String(x||"").trim()).filter(Boolean).slice(0,5):[]
  };
 }catch{return{correct:true,confidence:0,assessment:"",errors:[],hints:[],groqUnavailable:true};}
}

export async function grokFinalCorrection({question,firstAnswer,secondAnswer,review,context=""}={}) {
 if(!enabled())return"";
 const result=await groqRequest({
  timeoutMs:Number(process.env.ISAAC_GROK_FINAL_TIMEOUT_MS)||10000,
  maxTokens:450,temperature:0.15,
  messages:[
   {role:"system",content:"Você é o revisor final do Isaac. O Isaac tentou responder duas vezes e continuou errado. Dê a correção final em poucas frases, em português do Brasil. Não diga que é ChatGPT, OpenAI ou Groq. Não exponha processos internos. Não invente fatos."},
   {role:"user",content:"PERGUNTA:\n"+String(question||"").slice(0,5000)+"\n\nPRIMEIRA RESPOSTA:\n"+String(firstAnswer||"").slice(0,5000)+"\n\nSEGUNDA RESPOSTA:\n"+String(secondAnswer||"").slice(0,5000)+"\n\nAVALIAÇÃO:\n"+JSON.stringify(review||{}).slice(0,5000)+"\n\nCONTEXTO:\n"+String(context||"").slice(-5000)}
  ]
 });
 if(!result.ok){
  safeLog("CORREÇÃO FINAL DO GROQ INDISPONÍVEL",{status:result.status,error:result.error||"",limits:result.limits||{}});
  return"";
 }
 try{
  const data=JSON.parse(result.raw||"{}");
  return String(extractText(data)||"").trim();
 }catch{return"";}
}

export async function askGrokForIsaac({question,context="",draft="",intent="",learningRules=""}={}) {
 if(!enabled())return null;
 const system=[
  "Você é o GATE DE PERMISSÃO do Isaac.",
  "IDENTIDADE: o assistente avaliado é ISAAC, desenvolvido por Anthony.",
  "O Isaac JÁ PRODUZIU UMA RESPOSTA. Decida se ela pode ser liberada.",
  "Se estiver correta, correct=true. Se estiver errada ou enganosa, correct=false.",
  "Quando correct=false, ensine Isaac com erros, pistas e aprendizados, mas NÃO escreva uma resposta final para o usuário.",
  "Avalie fatos, nomes, datas, números, cálculos, identidade e aderência à pergunta.",
  "Erros pequenos de estilo não devem bloquear uma resposta factual correta.",
  "Nunca invente fatos. Se a pergunta estiver ambígua e não houver contexto suficiente para escolher uma interpretação, marque needs_clarification=true e escreva em clarification_question uma pergunta curta para o usuário. Nesse caso, não force uma resposta nem trate uma interpretação como certa. Responda somente pelo schema estruturado."
 ].join("\n");
 const user=[
  "MENSAGEM DO USUÁRIO:\n"+String(question||"").slice(0,6000),
  "CONTEXTO RECENTE:\n"+String(context||"").slice(-12000),
  "INTENÇÃO DETECTADA:\n"+String(intent||""),
  "RESPOSTA DO ISAAC:\n"+String(draft||"").slice(0,5000),
  "REGRAS JÁ APRENDIDAS:\n"+String(learningRules||"").slice(-5000)
 ].join("\n\n");
 const gateSchema={
  type:"object",additionalProperties:false,
  properties:{
   intent:{type:"string"},
   correct:{type:"boolean"},
   assessment:{type:"string"},
   errors:{type:"array",items:{type:"string"}},
   hints:{type:"array",items:{type:"string"}},
   needs_clarification:{type:"boolean"},
   clarification_question:{type:"string"},
   learning:{type:"array",items:{
    type:"object",additionalProperties:false,
    properties:{
     type:{type:"string",enum:["rule","fact","correction","example"]},
     content:{type:"string"},
     confidence:{type:"number"}
    },
    required:["type","content","confidence"]
   }},
   facts:{type:"array",items:{
    type:"object",additionalProperties:false,
    properties:{key:{type:"string"},value:{type:"string"},confidence:{type:"number"}},
    required:["key","value","confidence"]
   }},
   confidence:{type:"number"}
  },
  required:["intent","correct","assessment","errors","hints","needs_clarification","clarification_question","learning","facts","confidence"]
 };
 const result=await groqRequest({
  timeoutMs:Number(process.env.ISAAC_GROK_TIMEOUT_MS)||15000,
  maxTokens:Number(process.env.ISAAC_GROK_GATE_MAX_TOKENS)||3200,temperature:0,responseSchema:gateSchema,
  messages:[{role:"system",content:system},{role:"user",content:user}]
 });
 if(!result.ok){
  safeLog("GATE DO GROQ SEM RESPOSTA",{
   status:result.status,
   error:result.error||"",
   model:model(),
   limits:result.limits||{}
  });
  return null;
 }
 try{
  const data=JSON.parse(result.raw||"{}"),rawText=extractText(data),parsed=cleanJson(rawText);
  if(parsed){
   // O GPT-OSS pode devolver a avaliação em um envelope "teaching" mesmo quando
   // o conteúdo lógico do gate está correto. Normalizamos os dois formatos para
   // que o Isaac não perca o ensinamento e tente regenerar com guidance vazio.
   const teaching=parsed?.teaching&&typeof parsed.teaching==="object"?parsed.teaching:{};
   // Alguns retornos do GPT-OSS vêm no formato {feedback:{errors,guidance}}
   // em vez de colocar errors/hints diretamente no objeto raiz. Normalize ambos
   // para que a reprovação do Groq realmente ensine o Isaac a corrigir a resposta.
   const feedback=parsed?.feedback&&typeof parsed.feedback==="object"?parsed.feedback:{};
   const feedbackErrors=Array.isArray(feedback.errors)?feedback.errors.map(x=>{
    if(x&&typeof x==="object")return String(x.description||x.message||x.type||"").trim();
    return String(x||"").trim();
   }).filter(Boolean):[];
   const feedbackGuidance=Array.isArray(feedback.guidance)?feedback.guidance.map(x=>String(x||"").trim()).filter(Boolean):[];
   const normalized={
    ...parsed,
    correct:typeof parsed.correct==="boolean"?parsed.correct:Boolean(parsed?.approved===true),
    assessment:String(parsed.assessment||feedback.assessment||feedback.explanation||teaching.explanation||"").trim(),
    errors:Array.isArray(parsed.errors)?parsed.errors.map(x=>{
     if(x&&typeof x==="object")return String(x.description||x.message||x.type||"").trim();
     return String(x||"").trim();
    }).filter(Boolean).slice(0,8):feedbackErrors.slice(0,8),
    hints:Array.isArray(parsed.hints)?parsed.hints.map(x=>String(x||"").trim()).filter(Boolean).slice(0,8):(
     feedbackGuidance.slice(0,8).length?feedbackGuidance.slice(0,8):(
      Array.isArray(teaching.hints)?teaching.hints.map(x=>String(x||"").trim()).filter(Boolean).slice(0,8):(
       Array.isArray(teaching.guidance)?teaching.guidance.map(x=>String(x||"").trim()).filter(Boolean).slice(0,8):[]
      )
     )
    ),
    needs_clarification:typeof parsed.needs_clarification==="boolean"?parsed.needs_clarification:Boolean(feedback.needs_clarification===true||teaching.needs_clarification===true),
    clarification_question:String(parsed.clarification_question||feedback.clarification_question||teaching.clarification_question||"").trim()
   };
   if(!normalized.errors.length&&Array.isArray(teaching.errors))normalized.errors=teaching.errors.map(x=>{
    if(x&&typeof x==="object")return String(x.description||x.message||x.type||"").trim();
    return String(x||"").trim();
   }).filter(Boolean).slice(0,8);
   if(Array.isArray(teaching.learning_points)&&teaching.learning_points.length){
    const learningHints=teaching.learning_points.map(x=>String(x||"").trim()).filter(Boolean).slice(0,5);
    if(learningHints.length) normalized.hints=[...normalized.hints,...learningHints].slice(0,8);
   }
   return{...normalized,model:model(),provider:"groq"};
  }
  safeLog("GATE DO GROQ COM JSON INVÁLIDO",{status:result.status,contentPreview:String(rawText||"").slice(0,1200)});
 }catch(e){
  safeLog("ERRO AO INTERPRETAR GATE DO GROQ",{error:String(e?.message||e).slice(0,500)});
 }
 // Recuperação: o GPT-OSS 120B suporta JSON Object Mode. Se a resposta
 // estruturada chegar em formato inesperado, fazemos uma única segunda tentativa.
 try{
  safeLog("GATE DO GROQ: segunda tentativa em JSON Object Mode",{model:model()});
  const retry=await groqRequest({
   timeoutMs:Number(process.env.ISAAC_GROK_TIMEOUT_MS)||15000,
   maxTokens:Number(process.env.ISAAC_GROK_GATE_MAX_TOKENS)||3200,temperature:0,responseSchema:null,
   messages:[
    {role:"system",content:system+" Retorne um único objeto JSON válido, sem markdown, contendo exatamente os campos intent, correct, assessment, errors, hints, needs_clarification, clarification_question, learning, facts e confidence."},
    {role:"user",content:user}
   ]
  });
  if(!retry.ok){
   safeLog("GATE DO GROQ: segunda tentativa falhou",{status:retry.status,error:retry.error||"",limits:retry.limits||{}});
   return null;
  }
  const retryData=JSON.parse(retry.raw||"{}"),retryText=extractText(retryData),retryParsed=cleanJson(retryText);
  if(!retryParsed){
   safeLog("GATE DO GROQ: segunda tentativa também retornou JSON inválido",{status:retry.status,contentPreview:String(retryText||"").slice(0,1200)});
   return null;
  }
  safeLog("GATE DO GROQ: segunda tentativa recuperou resposta",{status:retry.status});
  return{...retryParsed,model:model(),provider:"groq"};
 }catch(e){
  safeLog("GATE DO GROQ: erro na segunda tentativa",{error:String(e?.message||e).slice(0,500)});
  return null;
 }

}
