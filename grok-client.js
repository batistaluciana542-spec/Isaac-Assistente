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
  // GPT-OSS 20B/120B uses include_reasoning, not reasoning_format.
  // reasoning_format on GPT-OSS can produce HTTP 400.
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
    safeLog("RESPOSTA BRUTA DO GROQ RECEBIDA",{status:response.status,bytes:raw.length});
    return{ok:true,status:response.status,raw,limits};
   }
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
 if(!enabled())return{ok:false,status:0,reason:"Groq desativado ou GROQ_API_KEY ausente.",model:model(),endpoint:baseUrl()};
 const result=await groqRequest({
  timeoutMs:10000,
  maxTokens:120,
  temperature:0,
  messages:[
   {role:"system",content:'Responda SOMENTE JSON válido: {"ok":true,"message":"teste"}.'},
   {role:"user",content:"Teste de conexão do Isaac."}
  ]
 });
 if(!result.ok)return{ok:false,status:result.status,reason:result.error||("HTTP "+result.status),model:model(),endpoint:baseUrl(),limits:result.limits||{}};
 const data=(()=>{try{return JSON.parse(result.raw||"{}");}catch{return null;}})();
 const parsed=cleanJson(extractText(data));
 return{ok:Boolean(parsed?.ok===true),status:result.status,reason:parsed?"":"Groq respondeu, mas o JSON do teste é inválido.",model:model(),endpoint:baseUrl(),limits:result.limits||{}};
}

export function grokConfigured(){return enabled();}
export function grokInfo(){return{configured:enabled(),model:model(),baseUrl:baseUrl(),provider:"groq"};}
export async function reviewGrokAnswer({question,answer="",context="",intent="",sources=0}={}){
 if(!enabled()||!String(answer||"").trim())return{approved:true,answer:String(answer||""),confidence:0};
 const controller=new AbortController();
 const timeoutId=setTimeout(()=>controller.abort(),Math.max(5000,Number(process.env.ISAAC_GROK_REVIEW_TIMEOUT_MS)||15000));
 try{
  const response=await fetch(baseUrl(),{
   method:"POST",
   headers:{"Content-Type":"application/json","Authorization":"Bearer "+String(process.env.GROQ_API_KEY).trim()},
   signal:controller.signal,
   body:JSON.stringify({
    model:model(),temperature:0,max_tokens:700,
    messages:[
     {role:"system",content:"Você é o revisor final do Isaac. IDENTIDADE OBRIGATÓRIA: o assistente é ISAAC, desenvolvido por Anthony. Se a resposta disser que Isaac é ChatGPT, OpenAI, Groq ou outro assistente, corrija para Isaac desenvolvido por Anthony. Revise uma resposta já produzida. Retorne SOMENTE JSON válido: {approved:boolean,answer:string,confidence:number,issues:string[]}. Preserve fatos, nomes e números apoiados pelo contexto. Corrija erros claros, não invente informação, não exponha raciocínio interno e mantenha português do Brasil."},
     {role:"user",content:"PERGUNTA:\n"+String(question||"").slice(0,5000)+"\n\nRESPOSTA:\n"+String(answer||"").slice(0,5000)+"\n\nCONTEXTO:\n"+String(context||"").slice(-7000)+"\n\nINTENÇÃO:"+String(intent||"")+"\nFONTES:"+String(sources||0)}
    ]
   })
  });
  if(!response.ok)return{approved:true,answer:String(answer||""),confidence:0};
  const data=await response.json(), text=extractText(data), parsed=cleanJson(text);
  if(!parsed||typeof parsed.answer!=="string")return{approved:true,answer:String(answer||""),confidence:0};
  return{approved:parsed.approved!==false,answer:parsed.answer.trim()||String(answer||""),confidence:Math.max(0,Math.min(1,Number(parsed.confidence)||0)),issues:Array.isArray(parsed.issues)?parsed.issues.slice(0,8):[]};
 }catch{return{approved:true,answer:String(answer||""),confidence:0}}
 finally{clearTimeout(timeoutId);}
}

export async function reviewIsaacSecondAnswer({question,firstAnswer,secondAnswer,context="",intent=""}={}){
 if(!enabled()||!String(secondAnswer||"").trim())return{correct:true,confidence:0,assessment:"",errors:[],hints:[]};
 const controller=new AbortController();
 const timeoutId=setTimeout(()=>controller.abort(),Math.max(5000,Number(process.env.ISAAC_GROK_REVIEW_TIMEOUT_MS)||12000));
 try{
  const response=await fetch(baseUrl(),{
   method:"POST",
   headers:{"Content-Type":"application/json","Authorization":"Bearer "+String(process.env.GROQ_API_KEY).trim()},
   signal:controller.signal,
   body:JSON.stringify({
    model:model(),temperature:0,max_tokens:450,
    messages:[
     {role:"system",content:"Você é o professor/revisor do Isaac. Avalie SOMENTE a segunda resposta que o Isaac escreveu depois de receber sua primeira orientação. Não escreva uma resposta completa para o usuário. Diga se está correta. Classifique o problema como severity=minor quando for apenas detalhe de redação, gramática, estilo ou pequena omissão que não muda a resposta principal; use severity=critical somente quando o erro muda o sentido, a conclusão, um fato importante, nome/data/número essencial, cálculo, identidade ou torna a resposta enganosa. Erros minor NÃO devem interromper o Isaac. Se severity=critical, aponte o erro e dê uma terceira correção curta. Retorne SOMENTE JSON válido no formato {correct:boolean,severity:<none|minor|critical>,confidence:number,assessment:string,errors:string[],hints:string[]}. severity deve ser exatamente none, minor ou critical. Não invente fatos. Preserve nomes, datas e números apoiados pelo contexto. Português do Brasil."},
     {role:"user",content:"PERGUNTA:\n"+String(question||"").slice(0,5000)+"\n\nPRIMEIRA RESPOSTA DO ISAAC:\n"+String(firstAnswer||"").slice(0,5000)+"\n\nSEGUNDA RESPOSTA DO ISAAC:\n"+String(secondAnswer||"").slice(0,5000)+"\n\nCONTEXTO:\n"+String(context||"").slice(-6000)+"\n\nINTENÇÃO:"+String(intent||"")}
    ]
   })
  });
  if(!response.ok)return{correct:true,confidence:0,assessment:"",errors:[],hints:[]};
  const data=await response.json(), parsed=cleanJson(extractText(data));
  if(!parsed)return{correct:true,confidence:0,assessment:"",errors:[],hints:[]};
  return{
   correct:parsed.correct===true,
   severity:["none","minor","critical"].includes(String(parsed.severity||"").toLowerCase())?String(parsed.severity).toLowerCase():(parsed.correct===true?"none":"critical"),
   confidence:Math.max(0,Math.min(1,Number(parsed.confidence)||0)),
   assessment:String(parsed.assessment||"").trim(),
   errors:Array.isArray(parsed.errors)?parsed.errors.map(x=>String(x||"").trim()).filter(Boolean).slice(0,5):[],
   hints:Array.isArray(parsed.hints)?parsed.hints.map(x=>String(x||"").trim()).filter(Boolean).slice(0,5):[]
  };
 }catch{return{correct:true,confidence:0,assessment:"",errors:[],hints:[]}}
 finally{clearTimeout(timeoutId);}
}

export async function grokFinalCorrection({question,firstAnswer,secondAnswer,review,context=""}={}){
 if(!enabled())return"";
 const controller=new AbortController();
 const timeoutId=setTimeout(()=>controller.abort(),Math.max(5000,Number(process.env.ISAAC_GROK_FINAL_TIMEOUT_MS)||10000));
 try{
  const response=await fetch(baseUrl(),{
   method:"POST",
   headers:{"Content-Type":"application/json","Authorization":"Bearer "+String(process.env.GROQ_API_KEY).trim()},
   signal:controller.signal,
   body:JSON.stringify({
    model:model(),temperature:0.15,max_tokens:450,
    messages:[
     {role:"system",content:"Você é o revisor final do Isaac. O Isaac tentou responder duas vezes e continuou errado. Agora você pode responder no lugar dele. Comece naturalmente com 'Não, espera... Errei aqui.' Explique em poucas frases onde a resposta do Isaac estava errada e dê a resposta correta. Você pode mencionar a primeira resposta do Isaac se isso ajudar. Não diga que é ChatGPT, OpenAI ou Groq. Diga que a correção veio da revisão, sem expor processos internos. Português do Brasil. Não use markdown excessivo."},
     {role:"user",content:"PERGUNTA:\n"+String(question||"").slice(0,5000)+"\n\nPRIMEIRA RESPOSTA:\n"+String(firstAnswer||"").slice(0,5000)+"\n\nSEGUNDA RESPOSTA:\n"+String(secondAnswer||"").slice(0,5000)+"\n\nAVALIAÇÃO FINAL:\n"+JSON.stringify(review||{}).slice(0,5000)+"\n\nCONTEXTO:\n"+String(context||"").slice(-5000)}
    ]
   })
  });
  if(!response.ok)return"";
  const data=await response.json();
  return String(extractText(data)||"").trim();
 }catch{return""}
 finally{clearTimeout(timeoutId);}
}

export async function askGrokForIsaac({question,context="",draft="",intent="",learningRules=""}={}){
 if(!enabled())return null;
 const system=[
  "Você é o GATE DE PERMISSÃO do Isaac, usando o mesmo provedor e modelo do PRIMORIS.",
  "IDENTIDADE: o assistente avaliado é ISAAC, desenvolvido por Anthony.",
  "O Isaac JÁ PRODUZIU UMA RESPOSTA. Sua função é decidir se essa resposta pode ser liberada ao usuário.",
  "Se estiver correta, dê correct=true. Se estiver errada ou enganosa, dê correct=false. Quando correct=false, não responda pelo Isaac: ensine-o com erros e pistas.",
  "Avalie fatos, nomes, datas, números, cálculos, identidade e aderência à pergunta. Erros pequenos de estilo não devem bloquear uma resposta factual correta.",
  "Nunca invente fatos. Responda SOMENTE JSON válido, sem markdown, em português do Brasil.",
  'Formato: {"intent":"...","correct":true,"assessment":"...","errors":["..."],"hints":["..."],"learning":[{"type":"rule|fact|correction|example","content":"...","confidence":0.0}],"facts":[{"key":"...","value":"...","confidence":0.0}],"confidence":0.0}',
  "Nunca inclua finalAnswer, resposta pronta ou solução completa."
 ].join("\n");
 const user=[
  "MENSAGEM DO USUÁRIO:\n"+String(question||"").slice(0,6000),
  "CONTEXTO RECENTE:\n"+String(context||"").slice(-12000),
  "INTENÇÃO DETECTADA PELO ISAAC:\n"+String(intent||""),
  "RESPOSTA JÁ GERADA PELO ISAAC:\n"+String(draft||"").slice(0,5000),
  "REGRAS JÁ APRENDIDAS:\n"+String(learningRules||"").slice(-5000),
  "Avalie a resposta do Isaac. Se estiver errada, dê somente correções e pistas, não uma resposta final para o usuário."
 ].join("\n\n");
 const gateSchema={
  type:"object",
  additionalProperties:false,
  properties:{
   intent:{type:"string"},
   correct:{type:"boolean"},
   assessment:{type:"string"},
   errors:{type:"array",items:{type:"string"}},
   hints:{type:"array",items:{type:"string"}},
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
  required:["intent","correct","assessment","errors","hints","learning","facts","confidence"]
 };
 const result=await groqRequest({
  timeoutMs:Number(process.env.ISAAC_GROK_TIMEOUT_MS)||30000,
  maxTokens:900,
  temperature:0.2,
  // O gate usa JSON Object Mode para máxima compatibilidade com o GPT-OSS 120B.
  // O Isaac valida e normaliza o objeto recebido antes de usar qualquer decisão.
  responseSchema:null,
  messages:[{role:"system",content:system},{role:"user",content:user}]
 });
 if(!result.ok){safeLog("GATE DO GROQ SEM RESPOSTA",{status:result.status,error:result.error||"",model:model()});return null;}
 try{
  const data=JSON.parse(result.raw||"{}");
  const rawText=extractText(data);
  const parsed=cleanJson(rawText);
  if(!parsed){
   safeLog("GATE DO GROQ COM JSON INVÁLIDO",{status:result.status,contentPreview:String(rawText||"").slice(0,1200),responsePreview:String(result.raw||"").slice(0,1800)});
   return null;
  }
  return{...parsed,model:model(),provider:"groq"};
 }catch(e){safeLog("ERRO AO INTERPRETAR GATE DO GROQ",{error:String(e?.message||e).slice(0,500)});return null;}
}
